const { User, RechargeOrder, Balance, BalanceLog } = require('../../database');
const { generateOrderNo } = require('../../utils/helpers');
const { PLATFORM_ADDRESS } = require('../../config/config');
const logger = require('../../utils/logger');

// 预设金额（TRX 和 USDT）
const PRESET_AMOUNTS = {
  TRX: [10, 20, 50, 100],
  USDT: [10, 20, 50, 100]
};

module.exports = async (bot, chatId) => {
  const user = await User.findOne({ where: { telegramId: chatId.toString() } });
  if (!user) return bot.sendMessage(chatId, '请先使用 /bind 绑定地址。');

  const keyboard = {
    inline_keyboard: [
      [{ text: '💵 充值 TRX', callback_data: 'recharge_trx' }],
      [{ text: '💳 充值 USDT', callback_data: 'recharge_usdt' }],
      [{ text: '◀️ 返回', callback_data: 'profile_back' }]
    ]
  };
  await bot.sendMessage(chatId, '请选择充值币种：', { reply_markup: keyboard });
};

// 处理 TRX 充值
module.exports.handleTrx = async (bot, chatId, user) => {
  const amounts = PRESET_AMOUNTS.TRX;
  const keyboard = {
    inline_keyboard: [
      amounts.map(amount => ({ text: `${amount} TRX`, callback_data: `recharge_TRX_${amount}` })),
      [{ text: '✏️ 自定义金额', callback_data: 'recharge_TRX_custom' }],
      [{ text: '◀️ 返回', callback_data: 'recharge_back' }]
    ]
  };
  await bot.sendMessage(chatId, '请选择充值金额：', { reply_markup: keyboard });
};

// 处理 USDT 充值
module.exports.handleUsdt = async (bot, chatId, user) => {
  const amounts = PRESET_AMOUNTS.USDT;
  const keyboard = {
    inline_keyboard: [
      amounts.map(amount => ({ text: `${amount} USDT`, callback_data: `recharge_USDT_${amount}` })),
      [{ text: '✏️ 自定义金额', callback_data: 'recharge_USDT_custom' }],
      [{ text: '◀️ 返回', callback_data: 'recharge_back' }]
    ]
  };
  await bot.sendMessage(chatId, '请选择充值金额：', { reply_markup: keyboard });
};

// 处理预设金额
module.exports.handlePresetAmount = async (bot, chatId, user, currency, amount) => {
  await createOrder(bot, chatId, user, currency, amount);
};

// 处理自定义金额
module.exports.handleCustomAmount = async (bot, chatId, user, currency) => {
  const prompt = `请输入您要充值的 ${currency} 金额（最小 1 ${currency}）：`;
  bot.sendMessage(chatId, prompt, { reply_markup: { force_reply: true } })
    .then(sentMsg => {
      bot.onReplyToMessage(chatId, sentMsg.message_id, async replyMsg => {
        const amount = parseFloat(replyMsg.text);
        if (isNaN(amount) || amount < 1) {
          return bot.sendMessage(chatId, '金额无效，请输入大于等于 1 的数字。');
        }
        await createOrder(bot, chatId, user, currency, amount);
      });
    });
};

async function createOrder(bot, chatId, user, currency, amount) {
  const orderNo = generateOrderNo('RECH-');
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30分钟有效

  const order = await RechargeOrder.create({
    orderNo,
    userId: user.id,
    currency,
    baseAmount: amount,
    totalAmount: amount,
    status: 'pending',
    expiresAt
  });

  const message = 
    `充值订单已创建\n` +
    `订单号：\`${orderNo}\`\n` +
    `金额：${amount} ${currency}\n` +
    `请向以下地址转账：\n` +
    `\`${PLATFORM_ADDRESS}\`\n` +
    `memo：\`${orderNo}\`\n` +
    `请在30分钟内完成支付，逾期订单自动失效。`;

  await bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
}

// 返回充值主菜单
module.exports.handleBack = async (bot, chatId) => {
  await module.exports(bot, chatId);
};