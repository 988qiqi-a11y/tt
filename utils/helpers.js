const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
function generateOrderId() {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 8);
  return `ORD-${timestamp}-${random}`.toUpperCase();
}

/**
 * 生成充值订单号
 */
function generateOrderNo() {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `RECHARGE-${timestamp}-${random}`;
}

module.exports = { generateOrderId, generateOrderNo };