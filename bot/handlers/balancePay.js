const { User, Balance, BalanceLog, Address } = require('../../database');
const { createOrder } = require('../../services/catfeeClient');
const {
  ENERGY_PRICE,
  ENERGY_PER_UNIT,
  PLATFORM_ADDRESS,
  DAILY_TRX_USAGE_LIMIT,
  DAILY_USDT_USAGE_LIMIT,
  USAGE_LIMIT_MULTIPLIER,
  ADMIN_IDS
} = require('../../config/config');
const logger = require('../../utils/logger');
const { Op } = require('sequelize');

// 获取管理员ID数组
const adminIds = ADMIN_IDS ? ADMIN_IDS.split(',').map(id => id.trim()) : [];
if (adminIds.length === 0) {
  logger.warn('⚠️ 未配置管理员ID，风控告警消息将无法发送');
}
console.log('当前管理员ID列表:', adminIds);

/**
 * 处理余额不足的情况，发送充值引导
 */
async function handleInsufficientBalance(bot, chatId, currentBalance) {
  const insufficientMsg = 
    `❌ 余额不足，当前余额：${currentBalance} TRX\n\n` +
    `请向以下地址转账任意金额的 TRX 进行充值：\n` +
    `\`${PLATFORM_ADDRESS}\`\n` +
    `（点击地址即可复制）\n\n` +
    `转账成功后，系统将自动为您增加相应余额。`;
  
  const keyboard = {
    inline_keyboard: [
      [{ text: '📋 复制地址', callback_data: 'copy_address' }]
    ]
  };
  await bot.sendMessage(chatId, insufficientMsg, {
    parse_mode: 'Markdown',
    reply_markup: keyboard
  });
}

/**
 * 处理购买份数的输入和扣款逻辑
 * @param {Object} bot - Telegram bot 实例
 * @param {string} chatId - 聊天ID
 * @param {Object} user - 用户对象
 * @param {string} targetAddress - 接收能量的地址
 */
async function handleUnitsInput(bot, chatId, user, targetAddress) {
  // 获取当前余额
  const balance = await Balance.findOne({ where: { userId: user.id } });
  const currentBalance = balance ? balance.balance : 0;

  const promptMsg = 
    `💰 当前余额：**${currentBalance} TRX**\n` +
    `当前每份 **${ENERGY_PRICE} TRX**，获得 **${ENERGY_PER_UNIT} 能量**。\n` +
    `请输入您要购买的份数（例如 1）：`;

  bot.sendMessage(chatId, promptMsg, {
    parse_mode: 'Markdown',
    reply_markup: { force_reply: true }
  }).then((sentMsg) => {
    bot.onReplyToMessage(chatId, sentMsg.message_id, async (replyMsg) => {
      const units = parseInt(replyMsg.text);
      if (isNaN(units) || units <= 0) {
        return bot.sendMessage(chatId, '请输入有效的正整数份数。');
      }

      const totalCost = units * ENERGY_PRICE;
      // 重新获取余额（确保最新）
      const freshBalance = await Balance.findOne({ where: { userId: user.id } });
      if (!freshBalance || freshBalance.balance < totalCost) {
        return bot.sendMessage(chatId, `余额不足，需要 ${totalCost} TRX，当前余额 ${freshBalance ? freshBalance.balance : 0} TRX。`);
      }

      // ========== 使用风控检查 ==========
      const currency = 'TRX';
      const limit = DAILY_TRX_USAGE_LIMIT;
      const pauseLimit = limit * USAGE_LIMIT_MULTIPLIER;

      const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
      const dailyUsed = await BalanceLog.sum('amount', {
        where: {
          userId: user.id,
          type: 'purchase',
          currency: 'TRX',
          createdAt: { [Op.gte]: startOfDay }
        }
      }) || 0;

      // 注意：消费记录中 amount 为负数，取绝对值后再与阈值比较
      const totalConsumed = Math.abs(dailyUsed);
      const newTotalConsumed = totalConsumed + totalCost;
      console.log(`用户 ${user.telegramId} 今日已使用 ${totalConsumed}，本次消费 ${totalCost}，总计 ${newTotalConsumed}，阈值 ${limit}，暂停线 ${pauseLimit}`);

      // 超过暂停线（2倍阈值）
      if (newTotalConsumed > pauseLimit) {
        logger.warn(`用户 ${user.telegramId} 今日使用金额将达 ${newTotalConsumed} TRX，超过暂停线 ${pauseLimit}，拒绝购买`);
        // 修改：不告知用户具体原因，仅提示系统错误并引导联系客服
        await bot.sendMessage(chatId, `❌ 系统错误，请联系客服 @your_support 处理。`);
        for (const adminId of adminIds) {
          try {
            await bot.sendMessage(adminId, `🚨 用户 ${user.telegramId} 今日使用金额将达 ${newTotalConsumed} TRX，超过暂停线 ${pauseLimit}，已被禁止购买。`);
          } catch (err) {
            logger.error(`向管理员 ${adminId} 发送暂停告警失败: ${err.message}`);
          }
        }
        return;
      }

      // 超过阈值但未达暂停线，仅通知管理员
      if (newTotalConsumed > limit) {
        logger.warn(`用户 ${user.telegramId} 今日使用金额将达 ${newTotalConsumed} TRX，超过阈值 ${limit}`);
        for (const adminId of adminIds) {
          try {
            await bot.sendMessage(adminId, `⚠️ 用户 ${user.telegramId} 今日使用金额将达 ${newTotalConsumed} TRX，已超过阈值 ${limit}，请注意。`);
          } catch (err) {
            logger.error(`向管理员 ${adminId} 发送阈值告警失败: ${err.message}`);
          }
        }
      }
      // =================================

      // 扣除余额
      freshBalance.balance = parseFloat(freshBalance.balance) - totalCost;
      await freshBalance.save();

      // 记录使用流水（包含币种）
      await BalanceLog.create({
        userId: user.id,
        amount: -totalCost,
        type: 'purchase',
        relatedId: null,
        description: `余额支付购买 ${units} 份能量，目标地址: ${targetAddress}`,
        currency: 'TRX'
      });

      let orderSuccess = false;

      // 调用CatFee API为目标地址购买能量
      try {
        const result = await createOrder(targetAddress, units * ENERGY_PER_UNIT, '1h');
        if (result.code === 0) {
          orderSuccess = true;
          logger.info(`用户 ${user.telegramId} 余额支付成功，购买 ${units} 份能量，目标地址 ${targetAddress}，支付 ${totalCost} TRX`);
          await bot.sendMessage(chatId, `✅ 购买成功！已向地址 ${targetAddress} 委托 ${units * ENERGY_PER_UNIT} 能量，有效期1小时。`);
          await require('./start')(bot, { chat: { id: chatId } });
        } else {
          // 购买失败，退款
          freshBalance.balance = parseFloat(freshBalance.balance) + totalCost;
          await freshBalance.save();
          await BalanceLog.create({
            userId: user.id,
            amount: totalCost,
            type: 'refund',
            relatedId: null,
            description: `购买失败退款 ${totalCost} TRX`,
            currency: 'TRX'
          });
          logger.error(`用户 ${user.telegramId} 购买失败，已退款。错误：${result.msg || '未知错误'}`);
          await bot.sendMessage(chatId, `❌ 购买失败，已退款。错误：${result.msg || '未知错误'}`);
          await require('./start')(bot, { chat: { id: chatId } });
        }
      } catch (err) {
        if (orderSuccess) {
          logger.error(`用户 ${user.telegramId} 支付成功但后续处理出错: ${err.message}`);
          await require('./start')(bot, { chat: { id: chatId } }).catch(e => logger.error('返回主菜单失败:', e));
        } else {
          // 订单失败，退款
          freshBalance.balance = parseFloat(freshBalance.balance) + totalCost;
          await freshBalance.save();
          await BalanceLog.create({
            userId: user.id,
            amount: totalCost,
            type: 'refund',
            relatedId: null,
            description: `购买异常退款 ${totalCost} TRX`,
            currency: 'TRX'
          });
          logger.error(`用户 ${user.telegramId} 购买异常，已退款。错误：${err.message}`);
          await bot.sendMessage(chatId, `❌ 购买失败，已退款。请稍后重试。`);
          await require('./start')(bot, { chat: { id: chatId } });
        }
      }
    });
  });
}

// ==================== 主入口 ====================
module.exports = async (bot, chatId) => {
  const [user, created] = await User.findOrCreate({
    where: { telegramId: chatId.toString() },
    defaults: { tronAddress: null }
  });

  const balance = await Balance.findOne({ where: { userId: user.id } });
  if (!balance || balance.balance < ENERGY_PRICE) {
    return handleInsufficientBalance(bot, chatId, balance ? balance.balance : 0);
  }

  // 获取用户的所有地址
  const addresses = await Address.findAll({ where: { userId: user.id } });
  let inlineKeyboard = [];
  if (addresses.length > 0) {
    for (const addr of addresses) {
      const shortAddr = addr.address.slice(0, 6) + '...' + addr.address.slice(-4);
      const defaultMark = addr.isDefault ? '✅ ' : '';
      inlineKeyboard.push([{ text: `${defaultMark}${shortAddr}`, callback_data: `pay_use_addr_${addr.id}` }]);
    }
    inlineKeyboard.push([{ text: '➕ 添加新地址', callback_data: 'pay_enter_new' }]);
  } else {
    inlineKeyboard.push([{ text: '🔗 绑定地址', callback_data: 'profile_bind' }]);
    inlineKeyboard.push([{ text: '📝 输入新地址', callback_data: 'pay_enter_new' }]);
  }

  const addressKeyboard = { inline_keyboard: inlineKeyboard };
  await bot.sendMessage(chatId, '请选择接收能量的地址：点击地址按钮直接使用，或添加新地址。', { reply_markup: addressKeyboard });
};

// ==================== 回调处理函数 ====================
// 使用绑定地址（通过地址ID）
module.exports.handleUseAddress = async (bot, chatId, addressId) => {
  const address = await Address.findByPk(addressId);
  if (!address) return bot.sendMessage(chatId, '地址不存在。');
  const user = await User.findOne({ where: { telegramId: chatId.toString() } });
  if (!user) return bot.sendMessage(chatId, '用户不存在。');
  await handleUnitsInput(bot, chatId, user, address.address);
};

// 使用绑定地址（通过用户绑定的默认地址，兼容旧版）
module.exports.handleUseBound = async (bot, chatId) => {
  const user = await User.findOne({ where: { telegramId: chatId.toString() } });
  if (!user) return bot.sendMessage(chatId, '用户不存在，请重新 /start。');
  if (!user.tronAddress) {
    return bot.sendMessage(chatId, '您还没有绑定地址，请先在个人中心绑定。');
  }
  await handleUnitsInput(bot, chatId, user, user.tronAddress);
};

// 输入新地址
module.exports.handleEnterNew = async (bot, chatId) => {
  bot.sendMessage(chatId, '请输入要接收能量的TRON地址（以T开头）：', {
    reply_markup: { force_reply: true }
  }).then((sentMsg) => {
    bot.onReplyToMessage(chatId, sentMsg.message_id, async (replyMsg) => {
      const newAddress = replyMsg.text.trim();
      if (!newAddress.startsWith('T') || newAddress.length < 30) {
        return bot.sendMessage(chatId, '地址格式不正确，请重新输入。');
      }
      const user = await User.findOne({ where: { telegramId: chatId.toString() } });
      if (!user) return bot.sendMessage(chatId, '用户不存在。');
      await handleUnitsInput(bot, chatId, user, newAddress);
    });
  });
};