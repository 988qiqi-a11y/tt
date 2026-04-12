const config = require('../../config/config');
const logger = require('../../utils/logger');
const { getUsdtTransactions } = require('../../tron/query');
const { sequelize, BalanceLog, RechargeOrder, ServiceOrder, User, Balance } = require('../../database');
const { Op } = require('sequelize');

const MONITOR_ADDRESS = config.SWAP_MONITOR_ADDRESS;

let scanInterval = null;
let lastScanTimestamp = null;
let consecutiveErrors = 0;
const MAX_CONSECUTIVE_ERRORS = 5;
let botInstance = null;

const adminIds = config.ADMIN_IDS ? config.ADMIN_IDS.split(',').map(id => id.trim()) : [];

/**
 * 处理充值订单（RechargeOrder）
 */
async function handleRechargeOrder(order, txId, usdtAmount) {
  const user = await User.findByPk(order.userId);
  if (!user) {
    logger.error(`订单 ${order.orderNo} 用户不存在`);
    return false;
  }

  const [balance] = await Balance.findOrCreate({
    where: { userId: user.id },
    defaults: { balance: 0, usdtBalance: 0 }
  });
  balance.usdtBalance = parseFloat(balance.usdtBalance) + parseFloat(order.baseAmount);
  await balance.save();

  await BalanceLog.create({
    userId: user.id,
    amount: order.baseAmount,
    type: 'recharge',
    relatedId: txId,
    description: `充值 ${order.baseAmount} USDT (订单 ${order.orderNo})`,
    currency: 'USDT'
  });

  order.status = 'completed';
  order.txHash = txId;
  await order.save();

  logger.info(`用户 ${user.telegramId} 充值 ${order.baseAmount} USDT 成功，订单 ${order.orderNo}`);

  if (botInstance) {
    try {
      await botInstance.sendMessage(user.telegramId,
        `✅ 充值成功！您已增加 ${order.baseAmount} USDT。\n当前余额：${balance.usdtBalance.toFixed(2)} USDT`);
    } catch (err) {
      logger.error(`发送充值通知失败: ${err.message}`);
    }
  }
  return true;
}

/**
 * 处理服务订单（ServiceOrder）
 */
async function handleServiceOrder(order, txId, usdtAmount) {
  // 更新订单状态为 paid，并记录 txHash
  order.status = 'paid';
  order.txHash = txId;
  await order.save();

  logger.info(`用户 ${order.userId} 支付服务订单 ${order.orderNo} 成功，金额 ${usdtAmount} USDT`);

  // 发送用户通知（可选）
  const user = await User.findByPk(order.userId);
  if (user && botInstance) {
    await botInstance.sendMessage(user.telegramId,
      `✅ 支付成功！订单 ${order.orderNo} 已确认。正在为您处理开通...`);
  }

  // 调用通用订单处理函数（需要从 premium.js 导入）
  const { processPaidOrder } = require('../../bot/handlers/premium');
  await processPaidOrder(botInstance, order, 'usdt');
}

/**
 * 处理USDT入账
 */
async function processPayment(tx) {
  const txId = tx.transaction_id;
  const transaction = await sequelize.transaction();

  try {
    const existing = await BalanceLog.findOne({ where: { relatedId: txId, type: 'recharge' }, transaction });
    if (existing) {
      logger.debug(`交易 ${txId} 已处理，跳过`);
      await transaction.rollback();
      return;
    }

    const usdtAmount = parseFloat(tx.value) / 1e6;
    const fromAddress = tx.from;
    logger.info(`检测到USDT入账: ${usdtAmount} USDT 来自 ${fromAddress}`);

    // 优先匹配充值订单
    let order = await RechargeOrder.findOne({
      where: {
        totalAmount: usdtAmount,
        currency: 'USDT',
        status: 'pending',
        expiresAt: { [Op.gt]: new Date() }
      },
      transaction
    });

    if (order) {
      await handleRechargeOrder(order, txId, usdtAmount);
      await transaction.commit();
      return;
    }

    // 再匹配服务订单
    order = await ServiceOrder.findOne({
      where: {
        totalPrice: usdtAmount,
        status: 'pending',
        expiresAt: { [Op.gt]: new Date() }
      },
      transaction
    });

    if (order) {
      await handleServiceOrder(order, txId, usdtAmount);
      await transaction.commit();
      return;
    }

    logger.debug(`无匹配订单，忽略 ${usdtAmount} USDT 来自 ${fromAddress} (交易: ${txId})`);
    await transaction.rollback();

  } catch (err) {
    await transaction.rollback();
    logger.error(`处理支付交易时出错: ${err.message}`, { tx });
  }
}

async function scan() {
  try {
    const txs = await getUsdtTransactions(
      MONITOR_ADDRESS,
      lastScanTimestamp ? lastScanTimestamp + 1 : null
    );

    if (txs.length > 0) {
      lastScanTimestamp = txs[txs.length - 1].block_timestamp;
      for (const tx of txs) {
        await processPayment(tx);
      }
    }
    consecutiveErrors = 0;
  } catch (err) {
    consecutiveErrors++;
    if (err.response && err.response.status === 429) {
      logger.warn(`TronGrid 429限流，连续错误次数 ${consecutiveErrors}`);
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        logger.error('连续多次429，暂停扫描器');
        clearInterval(scanInterval);
        scanInterval = null;
      }
    } else {
      logger.error('支付监控扫描器错误:', err);
    }
  }
}

function startPaymentMonitor(bot) {
  if (scanInterval) return;
  botInstance = bot;
  lastScanTimestamp = Date.now();
  scanInterval = setInterval(scan, 2000);
  logger.info('支付监控扫描器已启动（间隔2秒），从当前时间开始监控');
}

function stopPaymentMonitor() {
  if (scanInterval) {
    clearInterval(scanInterval);
    scanInterval = null;
    logger.info('支付监控扫描器已停止');
  }
}

module.exports = { startPaymentMonitor, stopPaymentMonitor };