const { Order, User } = require('../../database');
const { generateOrderId } = require('../../utils/helpers');
const { ENERGY_PER_UNIT, MAX_ACTIVE_ORDERS_PER_SELLER, PLATFORM_ADDRESS } = require('../../config/config');

module.exports = async (bot, msg) => {
  const chatId = msg.chat.id;
  const telegramId = msg.from.id.toString();
  const text = msg.text.trim();

  // 检查用户是否已绑定地址
  const user = await User.findOne({ where: { telegramId } });
  if (!user || !user.tronAddress) {
    return bot.sendMessage(chatId, '请先使用 /bind 命令绑定您的 TRON 地址。');
  }

  // 解析命令：/sell 价格 份数
  const args = text.split(' ');
  if (args.length !== 3) {
    return bot.sendMessage(chatId, '格式错误。请使用：/sell <单价(TRX)> <份数>\n例如：/sell 2.2 5');
  }

  const price = parseFloat(args[1]);
  const units = parseInt(args[2]);

  if (isNaN(price) || price <= 0) {
    return bot.sendMessage(chatId, '价格必须是正数。');
  }
  if (isNaN(units) || units <= 0 || !Number.isInteger(units)) {
    return bot.sendMessage(chatId, '份数必须是正整数。');
  }

  // 检查活跃挂单数量限制
  const activeOrders = await Order.count({
    where: { sellerId: user.id, status: ['pending_seller_delegate', 'active', 'partially_matched'] }
  });
  if (activeOrders >= MAX_ACTIVE_ORDERS_PER_SELLER) {
    return bot.sendMessage(chatId, `您最多只能有 ${MAX_ACTIVE_ORDERS_PER_SELLER} 个活跃挂单，请先完成或取消部分挂单。`);
  }

  // 创建挂单
  const orderId = generateOrderId();
  const order = await Order.create({
    orderId,
    sellerId: user.id,
    pricePerUnit: price,
    totalUnits: units,
    remainingUnits: units,
    status: 'pending_seller_delegate', // 等待卖方委托
    sellerDelegated: false
  });

  // 提示卖方将能量委托到平台地址
  const totalEnergy = units * ENERGY_PER_UNIT;
bot.sendMessage(chatId,
  `挂单创建成功！订单号：${orderId}\n` +
  `请在1小时内将 ${totalEnergy} 能量委托到平台地址：\n` +
  `${PLATFORM_ADDRESS}\n` +
  `必须设置锁定3天（lock=true, lock_period=86400）\n` +
  `委托完成后，发送 /confirm ${orderId} 并附上交易哈希。`
);

  // 1小时后自动取消超时未委托的订单
  setTimeout(async () => {
    const freshOrder = await Order.findByPk(order.id);
    if (freshOrder && freshOrder.status === 'pending_seller_delegate') {
      freshOrder.status = 'cancelled';
      await freshOrder.save();
      bot.sendMessage(chatId, `订单 ${orderId} 因超时未委托已自动取消。`);
    }
  }, 60 * 60 * 1000);
};