const { User, Balance, ServiceOrder, BalanceLog, ServiceRecord } = require('../../database');
const config = require('../../config/config');
const { generateOrderNo } = require('../../utils/helpers');
const { Op } = require('sequelize');
const logger = require('../../utils/logger');
const { buyStars, buyPremium, FragmentError } = require('../../services/fragmentService');
const path = require('path');
const fs = require('fs');

// 管理员ID列表
const adminIds = config.ADMIN_IDS ? config.ADMIN_IDS.split(',').map(id => id.trim()) : [];

// 价格配置
const PRICES = {
  premium_3: parseFloat(process.env.PREMIUM_3_PRICE) || 13.5,
  premium_6: parseFloat(process.env.PREMIUM_6_PRICE) || 17,
  premium_12: parseFloat(process.env.PREMIUM_12_PRICE) || 31,
  stars: parseFloat(process.env.STARS_PRICE) || 0.018,
};

const userTemp = new Map();
let botInstance = null;

// ========== 视频 file_id 缓存 ==========
const videoFileIdCache = new Map();

/**
 * 安全应答回调查询，忽略超时错误
 */
async function safeAnswerCallback(callbackQuery) {
    if (!callbackQuery || !callbackQuery.id) return;
    try {
        await botInstance.answerCallbackQuery(callbackQuery.id);
    } catch (err) {
        if (err.message && err.message.includes('query is too old')) {
            // 忽略超时错误
            console.log('⚠️ 回调查询已过期，忽略');
        } else {
            console.error('应答回调查询失败:', err);
        }
    }
}

/**
 * 解析用户输入的用户名列表
 */
function parseUsernames(input) {
  const lines = input.split(/\s+|,|\n/);
  const valid = [];
  const invalid = [];
  for (let raw of lines) {
    raw = raw.trim();
    if (!raw) continue;
    let username = raw.startsWith('@') ? raw.slice(1) : raw;
    if (/^[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(username)) {
      valid.push({ username });
    } else {
      invalid.push(raw);
    }
  }
  return { valid, invalid };
}

/**
 * 发送管理员通知
 */
async function notifyAdmin(message) {
  for (const id of adminIds) {
    try {
      await botInstance.sendMessage(id, `🚨 ${message}`);
    } catch (e) {}
  }
}

/**
 * 退款函数
 */
async function refundOrder(order, user) {
  const balance = await Balance.findOne({ where: { userId: user.id } });
  if (balance) {
    balance.usdtBalance = parseFloat(balance.usdtBalance) + parseFloat(order.totalPrice);
    await balance.save();
    await BalanceLog.create({
      userId: user.id,
      amount: order.totalPrice,
      type: 'refund',
      description: `订单 ${order.orderNo} 处理失败，退款`,
      currency: 'USDT'
    });
    if (botInstance) {
      try {
        await botInstance.sendMessage(user.telegramId, `⚠️ 订单 ${order.orderNo} 处理失败，已为您退款 ${order.totalPrice} USDT。`);
      } catch (e) {}
    }
    notifyAdmin(`订单 ${order.orderNo} 处理失败，已退款 ${order.totalPrice} USDT 给用户 ${user.telegramId}`);
  }
}

/**
 * 处理已支付订单
 */
async function processPaidOrder(bot, order, paymentMethod) {
  const user = await User.findByPk(order.userId);
  if (!user) {
    logger.error(`订单 ${order.orderNo} 用户不存在`);
    return;
  }
  logger.info(`开始处理已支付订单 ${order.orderNo}，支付方式: ${paymentMethod}`);
  let usernames;
  try {
    usernames = JSON.parse(order.usernames);
    if (!Array.isArray(usernames)) throw new Error('usernames is not an array');
  } catch (e) {
    logger.error(`订单 ${order.orderNo} usernames 解析失败: ${order.usernames}`);
    await refundOrder(order, user);
    return;
  }
  const results = [];
  for (const item of usernames) {
    const cleanUsername = item.username.replace(/^@/, '');
    try {
      let fragmentResult;
      if (order.serviceType === 'stars') {
        fragmentResult = await buyStars(cleanUsername, order.quantity);
      } else {
        const months = order.serviceType.split('_')[1];
        fragmentResult = await buyPremium(cleanUsername, parseInt(months));
      }
      await ServiceRecord.create({
        orderNo: order.orderNo,
        username: item.username,
        serviceType: order.serviceType,
        quantity: order.quantity,
        fragmentTxId: fragmentResult.txId,
        status: 'success',
        activatedAt: new Date()
      });
      results.push({ username: item.username, success: true });
    } catch (error) {
      let userMessage = '', adminMessage = `订单 ${order.orderNo} 用户名 ${item.username} 购买失败`;
      if (error instanceof FragmentError) {
        adminMessage += `: ${error.message} (类型: ${error.type})`;
        userMessage = error.type === 'USERNAME_INVALID' ? `用户名 ${item.username} 无效，请联系客服核对。` : `系统错误，请联系客服。`;
      } else {
        adminMessage += `: ${error.message}`;
        userMessage = `系统错误，请联系客服。`;
      }
      await ServiceRecord.create({
        orderNo: order.orderNo,
        username: item.username,
        serviceType: order.serviceType,
        quantity: order.quantity,
        status: 'failed',
        failReason: adminMessage
      });
      if (userMessage) {
        try {
          await bot.sendMessage(user.telegramId, userMessage);
        } catch (msgErr) {
          logger.error(`发送用户失败通知出错: ${msgErr.message}`);
        }
      }
      notifyAdmin(adminMessage);
      results.push({ username: item.username, success: false, reason: adminMessage });
    }
  }
  const successCount = results.filter(r => r.success).length;
  const failCount = results.length - successCount;
  if (failCount === 0) {
    await bot.sendMessage(user.telegramId, '✅ 所有商品已成功开通！');
  } else {
    await bot.sendMessage(user.telegramId, `⚠️ 部分商品开通失败（成功${successCount}，失败${failCount}），请联系客服处理。`);
  }
  logger.info(`订单 ${order.orderNo} 处理完成，成功 ${successCount}，失败 ${failCount}`);
}

// ==================== 主入口 ====================
module.exports = async (bot, msg) => {
  botInstance = bot;
  const chatId = msg.chat.id;
  const telegramId = msg.from.id.toString();
  const user = await User.findOne({ where: { telegramId } });
  if (!user) return bot.sendMessage(chatId, '请先使用 /bind 绑定您的TRON地址。');

  const videoPath = path.join(__dirname, '../graph/sp1.mp4');
  const caption = 
    `🌟 **星星价格：${PRICES.stars} U/个**\n` +
    `(支持单次购买50-10000个星星)\n\n` +
    `💎 **会员价格：**\n` +
    `• 3个月：${PRICES.premium_3} USDT\n` +
    `• 6个月：${PRICES.premium_6} USDT\n` +
    `• 1年：${PRICES.premium_12} USDT`;

  const keyboard = {
    inline_keyboard: [
      [
        { text: '💎 购买会员', callback_data: 'premium_buy_membership' },
        { text: '✨ 购买星星', callback_data: 'premium_buy_stars' }
      ],
      [{ text: '❌ 关闭', callback_data: 'ignore' }]
    ]
  };

  if (fs.existsSync(videoPath)) {
    const fileName = path.basename(videoPath);
    let fileId = videoFileIdCache.get(fileName);
    if (fileId) {
      try {
        await bot.sendVideo(chatId, fileId, {
          caption: caption,
          parse_mode: 'Markdown',
          reply_markup: keyboard
        });
        console.log(`✅ 使用缓存的 file_id 发送视频: ${fileName}`);
        return;
      } catch (err) {
        console.error(`⚠️ 使用缓存 file_id 发送失败，尝试重新上传: ${err.message}`);
        videoFileIdCache.delete(fileName);
      }
    }
    try {
      const sent = await bot.sendVideo(chatId, videoPath, {
        caption: caption,
        parse_mode: 'Markdown',
        reply_markup: keyboard
      });
      if (sent.video && sent.video.file_id) {
        videoFileIdCache.set(fileName, sent.video.file_id);
        console.log(`💾 已缓存视频 file_id: ${fileName} -> ${sent.video.file_id}`);
      }
    } catch (err) {
      console.error(`❌ 发送视频失败: ${err.message}`);
      await bot.sendMessage(chatId, caption, { parse_mode: 'Markdown', reply_markup: keyboard });
    }
  } else {
    console.warn(`视频文件不存在: ${videoPath}，发送纯文本消息`);
    await bot.sendMessage(chatId, caption, { parse_mode: 'Markdown', reply_markup: keyboard });
  }
};

// ==================== 购买会员 ====================
module.exports.handleBuyMembership = async (bot, callbackQuery) => {
  const chatId = callbackQuery.message.chat.id;
  await safeAnswerCallback(callbackQuery);
  const keyboard = {
    inline_keyboard: [
      [
        { text: `3个月 ${PRICES.premium_3}U`, callback_data: 'premium_duration_3' },
        { text: `6个月 ${PRICES.premium_6}U`, callback_data: 'premium_duration_6' },
        { text: `1年 ${PRICES.premium_12}U`, callback_data: 'premium_duration_12' }
      ],
      [{ text: '◀️ 返回', callback_data: 'premium_back' }]
    ]
  };
  await bot.sendMessage(chatId, '请选择会员时长：', { reply_markup: keyboard });
};

// ==================== 购买星星 ====================
module.exports.handleBuyStars = async (bot, callbackQuery) => {
  const chatId = callbackQuery.message.chat.id;
  await safeAnswerCallback(callbackQuery);
  const sentMsg = await bot.sendMessage(chatId,
    `请输入您要购买的星星数量（最少50颗，最多10000颗）：\n当前价格：${PRICES.stars} USDT/颗`,
    { reply_markup: { force_reply: true } }
  );
  const replyListener = async (replyMsg) => {
    if (replyMsg.chat.id !== chatId) return;
    const quantity = parseInt(replyMsg.text);
    if (isNaN(quantity) || quantity < 50 || quantity > 10000) {
      await bot.sendMessage(chatId, '请输入50-10000之间的整数。');
      const newMsg = await bot.sendMessage(chatId, '请重新输入数量：', { reply_markup: { force_reply: true } });
      bot.once('message', (msg) => {
        if (msg.chat.id === chatId && msg.reply_to_message && msg.reply_to_message.message_id === newMsg.message_id) {
          replyListener(msg);
        }
      });
      return;
    }
    await module.exports.handleUsernameInput(bot, chatId, 'stars', quantity);
    bot.removeListener('message', replyListener);
  };
  bot.once('message', (msg) => {
    if (msg.reply_to_message && msg.reply_to_message.message_id === sentMsg.message_id) {
      replyListener(msg);
    }
  });
};

// ==================== 选择时长 ====================
module.exports.handleDuration = async (bot, callbackQuery, duration) => {
  const chatId = callbackQuery.message.chat.id;
  await safeAnswerCallback(callbackQuery);
  await module.exports.handleUsernameInput(bot, chatId, `premium_${duration}`, 1);
};

// ==================== 输入用户名 ====================
module.exports.handleUsernameInput = async (bot, chatId, serviceType, baseQuantity) => {
  // 清除可能残留的状态
  userTemp.delete(chatId);
  userTemp.delete(`confirm_${chatId}`);
  userTemp.set(chatId, { serviceType, baseQuantity });
  const prompt = 
    `请发送需要开通会员/赠送星星的 Telegram 用户名：\n- 支持批量，多个用户名请用空格、逗号或换行分隔\n- 格式示例：@user1 @user2  或   @user1, @user2\n- 每个用户名将以 @ 开头\n\n*注意：请仔细核对用户名，若用户名有误将导致购买失败且无法退款。*`;
  const sentMsg = await bot.sendMessage(chatId, prompt, { parse_mode: 'Markdown', reply_markup: { force_reply: true } });
  const replyListener = async (replyMsg) => {
    if (replyMsg.chat.id !== chatId) return;
    const input = replyMsg.text;
    const parsed = parseUsernames(input);
    const temp = userTemp.get(chatId);
    if (!temp) {
      await bot.sendMessage(chatId, '会话已过期，请重新选择商品。');
      return;
    }
    const unitPrice = temp.serviceType.startsWith('premium_') ? PRICES[temp.serviceType] : PRICES.stars;
    const totalPrice = parsed.valid.length * unitPrice * temp.baseQuantity;
    if (parsed.valid.length === 0) {
      await bot.sendMessage(chatId, '未检测到有效用户名，请重新输入。', {
        reply_markup: { inline_keyboard: [[{ text: '◀️ 返回重新输入', callback_data: 'premium_back_to_input' }]] }
      });
      const newMsg = await bot.sendMessage(chatId, '请重新输入用户名：', { reply_markup: { force_reply: true } });
      bot.once('message', (msg) => {
        if (msg.chat.id === chatId && msg.reply_to_message && msg.reply_to_message.message_id === newMsg.message_id) {
          replyListener(msg);
        }
      });
      return;
    }
    let msgText = `正在处理您的输入...\n\n`;
    if (parsed.valid.length > 0) {
      msgText += `**请确认以下用户名是否正确：**\n`;
      parsed.valid.forEach(v => msgText += `@${v.username}\n`);
    }
    if (parsed.invalid.length > 0) {
      msgText += `\n❌ 无法识别的用户名（已自动剔除）：\n`;
      parsed.invalid.forEach(v => msgText += `${v}\n`);
      msgText += `*请仔细核对用户名，若用户名有误将导致购买失败且无法退款。*\n`;
    }
    msgText += `\n总价：${parsed.valid.length} × ${unitPrice} = **${totalPrice.toFixed(2)} USDT**\n\n确认无误后请点击下方按钮生成订单。`;
    const keyboard = {
      inline_keyboard: [
        [
          { text: '✅ 确认，继续', callback_data: `premium_confirm_${chatId}` },
          { text: '❌ 取消', callback_data: 'premium_back' }
        ]
      ]
    };
    await bot.sendMessage(chatId, msgText, { parse_mode: 'Markdown', reply_markup: keyboard });
    userTemp.set(`confirm_${chatId}`, {
      serviceType: temp.serviceType,
      baseQuantity: temp.baseQuantity,
      unitPrice,
      totalPrice,
      validUsers: parsed.valid.map(v => ({ username: v.username })),
      invalidUsers: parsed.invalid
    });
    bot.removeListener('message', replyListener);
  };
  bot.once('message', (msg) => {
    if (msg.reply_to_message && msg.reply_to_message.message_id === sentMsg.message_id) {
      replyListener(msg);
    }
  });
};

// ==================== 确认订单 ====================
module.exports.handleConfirm = async (bot, callbackQuery) => {
  const chatId = callbackQuery.message.chat.id;
  await safeAnswerCallback(callbackQuery);
  const data = userTemp.get(`confirm_${chatId}`);
  if (!data) return bot.sendMessage(chatId, '会话已过期，请重新开始。');
  userTemp.delete(`confirm_${chatId}`);
  const user = await User.findOne({ where: { telegramId: chatId.toString() } });
  const orderNo = generateOrderNo('SVC-');
  let quantityValue;
  if (data.serviceType === 'stars') {
    quantityValue = data.baseQuantity;
  } else {
    quantityValue = data.validUsers.length;
  }
  console.log(`🔍 创建订单: serviceType=${data.serviceType}, quantity=${quantityValue}, totalPrice=${data.totalPrice}`);
  const order = await ServiceOrder.create({
    orderNo,
    userId: user.id,
    serviceType: data.serviceType,
    unitPrice: data.unitPrice,
    quantity: quantityValue,
    totalPrice: data.totalPrice,
    usernames: JSON.stringify(data.validUsers),
    invalidUsernames: JSON.stringify(data.invalidUsers),
    status: 'pending',
    expiredAt: new Date(Date.now() + 30 * 60 * 1000)
  });
  if (data.validUsers.length > 20) {
    notifyAdmin(`用户 ${user.telegramId} 一次性购买了 ${data.validUsers.length} 个商品，请注意处理。`);
  }
  const keyboard = {
    inline_keyboard: [
      [
        { text: '💳 USDT转账支付', callback_data: `premium_pay_usdt_${order.orderNo}` },
        { text: '💰 余额支付', callback_data: `premium_pay_balance_${order.orderNo}` }
      ]
    ]
  };
  await bot.sendMessage(chatId,
    `订单号：${order.orderNo}\n商品：${data.serviceType} × ${data.validUsers.length}\n总金额：${data.totalPrice.toFixed(2)} USDT\n\n请选择支付方式：`,
    { reply_markup: keyboard }
  );
};

// ==================== 返回上一级 ====================
module.exports.handleBack = async (bot, callbackQuery) => {
  const chatId = callbackQuery.message.chat.id;
  await safeAnswerCallback(callbackQuery);
  await module.exports(bot, { chat: { id: chatId }, from: { id: chatId } });
};

module.exports.handleBackToInput = async (bot, callbackQuery) => {
  const chatId = callbackQuery.message.chat.id;
  await safeAnswerCallback(callbackQuery);
  const temp = userTemp.get(chatId);
  if (temp) {
    await module.exports.handleUsernameInput(bot, chatId, temp.serviceType, temp.baseQuantity);
  } else {
    await module.exports.handleBack(bot, callbackQuery);
  }
};

// ==================== USDT转账支付 ====================
module.exports.handlePayUsdt = async (bot, callbackQuery, orderNo) => {
  const chatId = callbackQuery.message.chat.id;
  await safeAnswerCallback(callbackQuery);
  const order = await ServiceOrder.findOne({ where: { orderNo, status: 'pending' } });
  if (!order) return bot.sendMessage(chatId, '订单不存在或已过期，请重新下单。');
  const tail = Math.floor(Math.random() * 20 + 1) / 100;
  const totalAmount = parseFloat(order.totalPrice) + tail;
  order.paymentMethod = 'usdt';
  order.expiredAt = new Date(Date.now() + 30 * 60 * 1000);
  await order.save();
  const msg = 
    `请在 **30分钟** 内向以下地址转账 **${totalAmount.toFixed(2)} USDT**：\n` +
    `\`${config.SWAP_MONITOR_ADDRESS}\`\n` +
    `（点击地址即可复制）\n\n` +
    `转账成功后，系统将自动为您处理订单 **${order.orderNo}**。\n` +
    `⚠️ 请务必按指定金额转账，否则无法到账。`;
  const keyboard = {
    inline_keyboard: [[{ text: '❌ 关闭', callback_data: 'ignore' }]]
  };
  await bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: keyboard });
};

// ==================== 余额支付 ====================
module.exports.handlePayBalance = async (bot, callbackQuery, orderNo) => {
  const chatId = callbackQuery.message.chat.id;
  await safeAnswerCallback(callbackQuery);
  const order = await ServiceOrder.findOne({ where: { orderNo, status: 'pending' } });
  if (!order) return bot.sendMessage(chatId, '订单不存在或已过期，请重新下单。');
  const user = await User.findOne({ where: { telegramId: chatId.toString() } });
  const balance = await Balance.findOne({ where: { userId: user.id } });
  const totalPriceNum = parseFloat(order.totalPrice);
  const usdtBalanceNum = balance ? parseFloat(balance.usdtBalance) : 0;
  if (!balance || usdtBalanceNum < totalPriceNum) {
    return bot.sendMessage(chatId, `余额不足，当前 USDT 余额：${usdtBalanceNum.toFixed(2)} USDT，需支付 ${totalPriceNum.toFixed(2)} USDT。`);
  }
  balance.usdtBalance = usdtBalanceNum - totalPriceNum;
  await balance.save();
  await BalanceLog.create({
    userId: user.id,
    amount: -totalPriceNum,
    type: 'purchase',
    description: `支付服务订单 ${orderNo}`,
    currency: 'USDT'
  });
  order.status = 'paid';
  order.paymentMethod = 'balance';
  await order.save();
  await bot.sendMessage(chatId, `✅ 支付成功！订单 ${orderNo} 已确认，正在为您处理开通...`);
  await processPaidOrder(bot, order, 'balance');
};

// 导出内部函数
module.exports.processPaidOrder = processPaidOrder;