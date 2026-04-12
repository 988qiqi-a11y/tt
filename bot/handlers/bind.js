const { User, Address } = require('../../database');
const config = require('../../config/config'); // 引入配置，用于获取管理员ID
const { Op } = require('sequelize'); // 用于时间查询

/**
 * 添加地址核心逻辑（带风控）
 * @param {number} userId - 用户ID
 * @param {string} telegramId - Telegram ID
 * @param {string} tronAddress - 要绑定的TRON地址
 * @param {boolean} setDefault - 是否设为默认
 * @param {Object} bot - Telegram bot实例（用于发送通知）
 * @returns {Promise<{success: boolean, message: string}>}
 */
async function addAddress(userId, telegramId, tronAddress, setDefault = false, bot = null) {
  if (!tronAddress.startsWith('T') || tronAddress.length < 30) {
    return { success: false, message: '地址格式不正确，请检查后重新输入。' };
  }

  // 检查地址是否已存在
  const existing = await Address.findOne({ where: { userId, address: tronAddress } });
  if (existing) {
    return { success: false, message: '地址已存在，无需重复绑定。' };
  }

  // ========== 风控检查：24小时内绑定数量 ==========
  const oneDayAgo = new Date(Date.now() - 24 * 3600 * 1000);
  const bindCount = await Address.count({
    where: {
      userId,
      createdAt: { [Op.gt]: oneDayAgo }
    }
  });

  // 超过20个直接禁止
  if (bindCount >= 20) {
    return { success: false, message: '您24小时内绑定地址数量过多，已被限制。请联系客服。' };
  }

  // 超过10个且不到20个，只通知管理员（不阻断）
  if (bindCount >= 10 && bot) {
    const adminIds = config.ADMIN_IDS ? config.ADMIN_IDS.split(',').map(id => id.trim()) : [];
    for (const adminId of adminIds) {
      try {
        await bot.sendMessage(adminId, `⚠️ 用户 ${telegramId} 24小时内绑定地址数已达 ${bindCount + 1} 个，请注意。`);
      } catch (err) {
        console.error('发送管理员通知失败:', err.message);
      }
    }
  }
  // =============================================

  if (setDefault) {
    await Address.update({ isDefault: false }, { where: { userId } });
  }

  await Address.create({
    userId,
    address: tronAddress,
    isDefault: setDefault
  });

  return { success: true, message: '地址绑定成功！' };
}

// 主命令处理
module.exports = async (bot, msg) => {
  const chatId = msg.chat.id;
  const telegramId = msg.from.id.toString();
  const text = msg.text.trim();
  const args = text.split(' ');
  if (args.length !== 2) {
    return bot.sendMessage(chatId, '请提供您的 TRON 地址，例如：/bind TXYZ123...');
  }
  const tronAddress = args[1];

  let user = await User.findOne({ where: { telegramId } });
  if (!user) {
    user = await User.create({ telegramId });
  }

  const addressCount = await Address.count({ where: { userId: user.id } });
  const setDefault = addressCount === 0;

  // 调用 addAddress 并传入 bot 实例，以便发送管理员通知
  const result = await addAddress(user.id, telegramId, tronAddress, setDefault, bot);
  bot.sendMessage(chatId, result.message);
};

// 导出 addAddress 供其他模块使用（例如从余额支付或绑定流程中调用）
module.exports.addAddress = addAddress;