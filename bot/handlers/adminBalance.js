const { User, Balance, BalanceLog } = require('../../database');
const config = require('../../config/config');

module.exports = async (bot, msg) => {
  const chatId = msg.chat.id;
  const fromId = msg.from.id.toString();
  const text = msg.text.trim();
  const args = text.split(' ');

  // 检查是否为管理员
  const adminIds = config.ADMIN_IDS ? config.ADMIN_IDS.split(',').map(id => id.trim()) : [];
  if (!adminIds.includes(fromId)) {
    return bot.sendMessage(chatId, '❌ 无权使用此命令。');
  }

  // 参数格式：/admin_balance <目标用户ID> <金额> [币种]
  if (args.length < 3 || args.length > 4) {
    return bot.sendMessage(chatId, '用法：/admin_balance <目标用户ID> <金额> [币种]\n例如：/admin_balance 7272363122 100 TRX');
  }

  const targetUserId = args[1];
  const amountStr = args[2];
  const currency = (args[3] || 'TRX').toUpperCase();

  if (currency !== 'TRX' && currency !== 'USDT') {
    return bot.sendMessage(chatId, '币种必须为 TRX 或 USDT');
  }

  const amount = parseFloat(amountStr);
  if (isNaN(amount)) {
    return bot.sendMessage(chatId, '金额必须为数字');
  }

  // 查找目标用户
  const targetUser = await User.findOne({ where: { telegramId: targetUserId } });
  if (!targetUser) {
    return bot.sendMessage(chatId, `用户 ${targetUserId} 不存在，请先使用 /start 激活。`);
  }

  // 获取或创建余额记录
  const [balance] = await Balance.findOrCreate({
    where: { userId: targetUser.id },
    defaults: { balance: 0, usdtBalance: 0 }
  });

  // 根据币种更新余额
  let oldBalance, newBalance;
  if (currency === 'TRX') {
    oldBalance = balance.balance;
    balance.balance = parseFloat(balance.balance) + amount;
    newBalance = balance.balance;
  } else {
    oldBalance = balance.usdtBalance;
    balance.usdtBalance = parseFloat(balance.usdtBalance) + amount;
    newBalance = balance.usdtBalance;
  }
  await balance.save();

  // 记录流水
  await BalanceLog.create({
    userId: targetUser.id,
    amount: amount,
    type: amount > 0 ? 'recharge' : 'refund',
    relatedId: `admin_${Date.now()}`,
    description: `管理员操作：${fromId} 执行 ${amount > 0 ? '增加' : '扣除'} ${Math.abs(amount)} ${currency}`,
    currency: currency
  });

  // 通知目标用户（可选）
  try {
    const action = amount > 0 ? '增加' : '扣除';
    await bot.sendMessage(targetUserId,
      `💰 管理员已为您 ${action} ${Math.abs(amount)} ${currency}。\n当前余额：${newBalance.toFixed(2)} ${currency}`);
  } catch (err) {
    console.error('通知目标用户失败:', err.message);
  }

  // 回复管理员
  bot.sendMessage(chatId,
    `✅ 操作成功！\n用户 ${targetUserId} 的 ${currency} 余额由 ${oldBalance.toFixed(2)} 变为 ${newBalance.toFixed(2)}`);
};