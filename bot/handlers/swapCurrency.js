const { User, Balance, BalanceLog } = require('../../database');
const { getTrxUsdtRate } = require('../../utils/exchangeRate');

// 临时存储用户选择的兑换方向
const swapTemp = new Map();

module.exports = async (bot, chatId) => {
  const keyboard = {
    inline_keyboard: [
      [
        { text: '⬆️ TRX → USDT', callback_data: 'swap_trx_to_usdt' },
        { text: '⬇️ USDT → TRX', callback_data: 'swap_usdt_to_trx' }
      ],
      [{ text: '◀️ 返回', callback_data: 'profile_back' }]
    ]
  };
  await bot.sendMessage(chatId, '请选择兑换方向：', { reply_markup: keyboard });
};

// 处理 TRX → USDT
module.exports.handleTrxToUsdt = async (bot, chatId) => {
  swapTemp.set(chatId, { direction: 'trx_to_usdt' });
  await bot.sendMessage(chatId, '请输入您要兑换的 TRX 数量：', {
    reply_markup: { force_reply: true }
  }).then((sentMsg) => {
    bot.onReplyToMessage(chatId, sentMsg.message_id, async (replyMsg) => {
      const amount = parseFloat(replyMsg.text);
      if (isNaN(amount) || amount <= 0) {
        return bot.sendMessage(chatId, '请输入有效的正数金额。');
      }

      const user = await User.findOne({ where: { telegramId: chatId.toString() } });
      if (!user) return bot.sendMessage(chatId, '用户不存在，请重新 /start。');

      const balance = await Balance.findOne({ where: { userId: user.id } });
      if (!balance || balance.balance < amount) {
        return bot.sendMessage(chatId, `TRX 余额不足，当前余额：${balance?.balance || 0} TRX`);
      }

      let rate;
      try {
        rate = await getTrxUsdtRate(); // rate = 1 TRX = ? USDT
      } catch (err) {
        return bot.sendMessage(chatId, '❌ 获取汇率失败，请稍后重试。');
      }

      const usdtAmount = amount * rate; // 不扣手续费
      const keyboard = {
        inline_keyboard: [
          [
            { text: '✅ 确认兑换', callback_data: `swap_confirm_trx_${amount}_${usdtAmount}` },
            { text: '❌ 取消', callback_data: 'profile_back' }
          ]
        ]
      };
      await bot.sendMessage(chatId,
        `您将兑换 **${amount} TRX** → **${usdtAmount.toFixed(2)} USDT**\n` +
        `汇率：1 TRX = ${rate} USDT\n\n` +
        `确认后将从您的 TRX 余额扣除，并增加 USDT 余额。`,
        { parse_mode: 'Markdown', reply_markup: keyboard }
      );
    });
  });
};

// 处理 USDT → TRX
module.exports.handleUsdtToTrx = async (bot, chatId) => {
  swapTemp.set(chatId, { direction: 'usdt_to_trx' });
  await bot.sendMessage(chatId, '请输入您要兑换的 USDT 数量：', {
    reply_markup: { force_reply: true }
  }).then((sentMsg) => {
    bot.onReplyToMessage(chatId, sentMsg.message_id, async (replyMsg) => {
      const amount = parseFloat(replyMsg.text);
      if (isNaN(amount) || amount <= 0) {
        return bot.sendMessage(chatId, '请输入有效的正数金额。');
      }

      const user = await User.findOne({ where: { telegramId: chatId.toString() } });
      if (!user) return bot.sendMessage(chatId, '用户不存在，请重新 /start。');

      const balance = await Balance.findOne({ where: { userId: user.id } });
      if (!balance || balance.usdtBalance < amount) {
        return bot.sendMessage(chatId, `USDT 余额不足，当前余额：${balance?.usdtBalance || 0} USDT`);
      }

      let rate;
      try {
        rate = await getTrxUsdtRate();
      } catch (err) {
        return bot.sendMessage(chatId, '❌ 获取汇率失败，请稍后重试。');
      }

      const trxAmount = amount / rate; // 不扣手续费
      const keyboard = {
        inline_keyboard: [
          [
            { text: '✅ 确认兑换', callback_data: `swap_confirm_usdt_${amount}_${trxAmount}` },
            { text: '❌ 取消', callback_data: 'profile_back' }
          ]
        ]
      };
      await bot.sendMessage(chatId,
        `您将兑换 **${amount} USDT** → **${trxAmount.toFixed(2)} TRX**\n` +
        `汇率：1 TRX = ${rate} USDT\n\n` +
        `确认后将从您的 USDT 余额扣除，并增加 TRX 余额。`,
        { parse_mode: 'Markdown', reply_markup: keyboard }
      );
    });
  });
};

// 确认兑换
module.exports.handleConfirm = async (bot, chatId, direction, fromAmount, toAmount) => {
  const user = await User.findOne({ where: { telegramId: chatId.toString() } });
  if (!user) return bot.sendMessage(chatId, '用户不存在。');

  const balance = await Balance.findOne({ where: { userId: user.id } });
  if (!balance) return bot.sendMessage(chatId, '余额记录不存在。');

  let success = false;
  if (direction === 'trx_to_usdt') {
    if (balance.balance < fromAmount) {
      return bot.sendMessage(chatId, 'TRX 余额不足，请重新查询。');
    }
    balance.balance = parseFloat(balance.balance) - fromAmount;
    balance.usdtBalance = parseFloat(balance.usdtBalance) + parseFloat(toAmount);
    success = true;
  } else if (direction === 'usdt_to_trx') {
    if (balance.usdtBalance < fromAmount) {
      return bot.sendMessage(chatId, 'USDT 余额不足，请重新查询。');
    }
    balance.usdtBalance = parseFloat(balance.usdtBalance) - fromAmount;
    balance.balance = parseFloat(balance.balance) + parseFloat(toAmount);
    success = true;
  }

  if (success) {
    await balance.save();
    await BalanceLog.create({
      userId: user.id,
      amount: direction === 'trx_to_usdt' ? -fromAmount : toAmount,
      type: 'swap',
      description: `兑换: ${direction === 'trx_to_usdt' ? 'TRX→USDT' : 'USDT→TRX'} ${fromAmount} → ${toAmount.toFixed(2)}`,
      currency: direction === 'trx_to_usdt' ? 'TRX' : 'USDT'
    });

    await bot.sendMessage(chatId,
      `✅ 兑换成功！\n` +
      `当前余额：\n` +
      `💰 TRX: ${balance.balance.toFixed(2)}\n` +
      `💵 USDT: ${balance.usdtBalance.toFixed(2)}`
    );
  }

  // 返回个人中心
  await require('./profile')(bot, chatId);
};

// 返回个人中心
module.exports.handleBack = async (bot, chatId) => {
  await require('./profile')(bot, chatId);
};