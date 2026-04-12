const { User, BalanceLog } = require('../../database');
const config = require('../../config/config');
const { Op } = require('sequelize');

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

  // 参数格式：/admin_reset_user <目标用户ID>
  if (args.length !== 2) {
    return bot.sendMessage(chatId, '用法：/admin_reset_user <用户ID>\n例如：/admin_reset_user 7272363122');
  }

  const targetUserId = args[1];

  // 查找目标用户
  const user = await User.findOne({ where: { telegramId: targetUserId } });
  if (!user) {
    return bot.sendMessage(chatId, `用户 ${targetUserId} 不存在。`);
  }

  // 计算当天开始时间
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  // 删除该用户当天的所有消费记录
  const deletedCount = await BalanceLog.destroy({
    where: {
      userId: user.id,
      type: 'purchase',
      createdAt: { [Op.gte]: startOfDay }
    }
  });

  // 回复管理员
  bot.sendMessage(chatId,
    `✅ 已重置用户 ${targetUserId} 的当日消费记录，共删除 ${deletedCount} 条记录。\n该用户现在可以继续购买。`
  );

  // 可选：通知用户（取消注释以启用）
  // try {
  //   await bot.sendMessage(targetUserId, `您的当日使用限制已被管理员重置，现在可以继续购买。`);
  // } catch (err) {}
};