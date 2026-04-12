const config = require('../../config/config');
const logger = require('../../utils/logger');
const { getRecentTransactions, getUsdtTransactions } = require('../../tron/query');
const { sequelize, User, Balance, BalanceLog, RechargeOrder } = require('../../database');
const TronWeb = require('tronweb');
const { Op } = require('sequelize');

let scanInterval = null;
let lastScanTimestampTrx = null;
let lastScanTimestampUsdt = null;
let consecutiveErrors = 0;
const MAX_CONSECUTIVE_ERRORS = 5;
let botInstance = null;

const invalidTxSet = new Set();
let activeOrdersCount = { TRX: 0, USDT: 0 };

// 风控阈值
const HOURLY_RECHARGE_LIMIT = 3;
const DAILY_TRX_LIMIT = 100;
const DAILY_USDT_LIMIT = 50;
const SINGLE_TRX_ALERT = 50000;
const SINGLE_USDT_ALERT = 20000;
const RESTRICT_MULTIPLIER = 2;

const adminIds = config.ADMIN_IDS ? config.ADMIN_IDS.split(',').map(id => id.trim()) : [];

async function sendWithRetry(chatId, text, retries = 3, delay = 1000) {
  for (let i = 0; i < retries; i++) {
    try {
      await botInstance.sendMessage(chatId, text, { parse_mode: 'Markdown' });
      return;
    } catch (err) {
      logger.warn(`发送消息失败（尝试 ${i+1}/${retries}）: ${err.message}`);
      if (i === retries - 1) throw err;
      await new Promise(resolve => setTimeout(resolve, delay * Math.pow(2, i)));
    }
  }
}

async function refreshActiveCount() {
  const counts = await RechargeOrder.findAll({
    where: {
      status: 'pending',
      expiresAt: { [Op.gt]: new Date() }
    },
    attributes: ['currency', [sequelize.fn('COUNT', sequelize.col('currency')), 'count']],
    group: ['currency']
  });
  activeOrdersCount.TRX = 0;
  activeOrdersCount.USDT = 0;
  counts.forEach(c => {
    activeOrdersCount[c.currency] = parseInt(c.dataValues.count);
  });
  return activeOrdersCount;
}

async function ensureScannerRunning() {
  await refreshActiveCount();
  if ((activeOrdersCount.TRX > 0 || activeOrdersCount.USDT > 0) && !scanInterval) {
    scanInterval = setInterval(scan, 2000);
    logger.info(`检测到活跃订单 (TRX:${activeOrdersCount.TRX}, USDT:${activeOrdersCount.USDT})，共享扫描器已启动（间隔2秒）`);
  } else if (activeOrdersCount.TRX === 0 && activeOrdersCount.USDT === 0 && scanInterval) {
    clearInterval(scanInterval);
    scanInterval = null;
    logger.info('无活跃订单，共享扫描器已暂停');
  }
}

async function addOrder() {
  await refreshActiveCount();
  await ensureScannerRunning();
}

async function removeOrder() {
  await refreshActiveCount();
  if (activeOrdersCount.TRX === 0 && activeOrdersCount.USDT === 0 && scanInterval) {
    clearInterval(scanInterval);
    scanInterval = null;
    logger.info('无活跃订单，共享扫描器已暂停');
  }
}

async function checkExpiredOrders() {
  try {
    const expiredOrders = await RechargeOrder.findAll({
      where: {
        status: 'pending',
        expiresAt: { [Op.lt]: new Date() }
      },
      include: [{ model: User, attributes: ['telegramId'] }]
    });
    for (const order of expiredOrders) {
      order.status = 'expired';
      await order.save();
      logger.info(`订单 ${order.orderNo} 已过期`);
      if (botInstance && order.User && order.User.telegramId) {
        try {
          const amount = parseFloat(order.totalAmount);
          await sendWithRetry(
            order.User.telegramId,
            `⏰ 您的充值订单已过期：\n订单号：\`${order.orderNo}\`\n金额：${amount.toFixed(2)} ${order.currency}\n未在30分钟内完成支付，已自动关闭。如需继续充值，请重新下单。`,
            3, 1000
          );
        } catch (msgErr) {
          logger.error(`发送过期通知最终失败: ${msgErr.message}`);
        }
      }
    }
    if (expiredOrders.length > 0) await refreshActiveCount();
  } catch (err) {
    logger.error('检查过期订单时出错:', err);
  }
}

async function processRecharge(tx, currency, tronWeb) {
  const txId = tx.txID || tx.transaction_id;
  logger.debug(`[processRecharge] 开始处理: txId=${txId}, currency=${currency}`);

  // 强烈去重：在开启事务前，先检查是否已处理过
  const alreadyProcessed = await BalanceLog.findOne({ where: { relatedId: txId, type: 'recharge' } });
  if (alreadyProcessed) {
    logger.debug(`[processRecharge] 交易 ${txId} 已在 BalanceLog 中存在，跳过处理`);
    return;
  }

  let transaction;
  try {
    let fromAddress, amount;

    if (currency === 'TRX') {
      if (tx.raw_data?.contract[0]?.type !== 'TransferContract') {
        logger.debug(`交易 ${txId} 类型不是转账，跳过`);
        invalidTxSet.add(txId);
        return;
      }
      const contract = tx.raw_data.contract[0].parameter.value;
      if (!contract || !contract.amount) {
        logger.error(`交易 ${txId} 缺少金额字段，跳过`);
        invalidTxSet.add(txId);
        return;
      }
      fromAddress = contract.owner_address;
      amount = contract.amount / 1e6;
    } else {
      if (!tx.token_info || tx.token_info.address !== 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t') {
        logger.debug(`忽略非 USDT 交易: ${txId}`);
        invalidTxSet.add(txId);
        return;
      }
      fromAddress = tx.from;
      amount = parseFloat(tx.value) / 1e6;
      if (isNaN(amount) || amount <= 0) {
        logger.error(`无效的 USDT 金额: ${tx.value}，交易ID: ${txId}`);
        invalidTxSet.add(txId);
        return;
      }
    }
    if (isNaN(amount) || amount <= 0) {
      logger.error(`无效的金额: ${amount}，交易ID: ${txId}`);
      invalidTxSet.add(txId);
      return;
    }

    // 开启事务
    transaction = await sequelize.transaction();

    // 事务内再次检查（防止并发）
    const existingInTx = await BalanceLog.findOne({ where: { relatedId: txId, type: 'recharge' }, transaction });
    if (existingInTx) {
      logger.debug(`交易 ${txId} 在事务内发现已处理，跳过`);
      await transaction.rollback();
      return;
    }

    const order = await RechargeOrder.findOne({
      where: {
        totalAmount: amount,
        currency,
        status: 'pending',
        expiresAt: { [Op.gt]: new Date() }
      },
      transaction
    });
    if (!order) {
      logger.debug(`无匹配订单，忽略 ${currency} 充值 ${amount} ${currency} 来自 ${fromAddress} (交易: ${txId})`);
      await transaction.rollback();
      return;
    }

    // 检查交易时间是否晚于订单创建时间
    if (tx.block_timestamp < order.createdAt.getTime()) {
      logger.debug(`交易时间早于订单创建时间，忽略 (交易: ${tx.block_timestamp} < 订单: ${order.createdAt.getTime()})`);
      await transaction.rollback();
      return;
    }

    const user = await User.findByPk(order.userId, { transaction });
    if (!user) {
      logger.error(`订单 ${order.orderNo} 用户不存在`);
      await transaction.rollback();
      return;
    }

    // ========== 风控检查 ==========
    const now = new Date();
    const oneHourAgo = new Date(now.getTime() - 3600 * 1000);
    const startOfDay = new Date(now); startOfDay.setHours(0,0,0,0);

    const hourlyCount = await BalanceLog.count({
      where: {
        userId: user.id,
        type: 'recharge',
        createdAt: { [Op.gt]: oneHourAgo }
      },
      transaction
    });

    const dailyTrxSum = await BalanceLog.sum('amount', {
      where: {
        userId: user.id,
        type: 'recharge',
        currency: 'TRX',
        createdAt: { [Op.gte]: startOfDay }
      },
      transaction
    }) || 0;
    const dailyUsdtSum = await BalanceLog.sum('amount', {
      where: {
        userId: user.id,
        type: 'recharge',
        currency: 'USDT',
        createdAt: { [Op.gte]: startOfDay }
      },
      transaction
    }) || 0;

    const restrictHourly = hourlyCount >= HOURLY_RECHARGE_LIMIT * RESTRICT_MULTIPLIER;
    const restrictTrxDaily = (currency === 'TRX' && dailyTrxSum + order.baseAmount > DAILY_TRX_LIMIT * RESTRICT_MULTIPLIER);
    const restrictUsdtDaily = (currency === 'USDT' && dailyUsdtSum + order.baseAmount > DAILY_USDT_LIMIT * RESTRICT_MULTIPLIER);

    if (restrictHourly || restrictTrxDaily || restrictUsdtDaily) {
      let reason = '';
      if (restrictHourly) reason = `每小时充值次数达到 ${hourlyCount} 次`;
      else if (restrictTrxDaily) reason = `当日TRX充值总额将超过 ${DAILY_TRX_LIMIT * RESTRICT_MULTIPLIER} TRX`;
      else if (restrictUsdtDaily) reason = `当日USDT充值总额将超过 ${DAILY_USDT_LIMIT * RESTRICT_MULTIPLIER} USDT`;

      logger.warn(`用户 ${user.telegramId} 触发风控暂停: ${reason}`);
      await transaction.rollback();
      await botInstance.sendMessage(user.telegramId, `⚠️ 您的充值行为异常 (${reason})，已触发风控暂停。请联系客服处理。`);
      for (const adminId of adminIds) {
        await botInstance.sendMessage(adminId, `🚨 用户 ${user.telegramId} 充值触发风控暂停。原因：${reason}`);
      }
      return;
    }

    const alertHourly = hourlyCount >= HOURLY_RECHARGE_LIMIT && hourlyCount < HOURLY_RECHARGE_LIMIT * RESTRICT_MULTIPLIER;
    const alertTrxDaily = (currency === 'TRX' && dailyTrxSum + order.baseAmount > DAILY_TRX_LIMIT && dailyTrxSum + order.baseAmount <= DAILY_TRX_LIMIT * RESTRICT_MULTIPLIER);
    const alertUsdtDaily = (currency === 'USDT' && dailyUsdtSum + order.baseAmount > DAILY_USDT_LIMIT && dailyUsdtSum + order.baseAmount <= DAILY_USDT_LIMIT * RESTRICT_MULTIPLIER);
    const alertSingleTrx = (currency === 'TRX' && order.baseAmount > SINGLE_TRX_ALERT);
    const alertSingleUsdt = (currency === 'USDT' && order.baseAmount > SINGLE_USDT_ALERT);

    if (alertHourly || alertTrxDaily || alertUsdtDaily || alertSingleTrx || alertSingleUsdt) {
      let alertMsg = '';
      if (alertHourly) alertMsg = `每小时充值次数 ${hourlyCount}`;
      else if (alertTrxDaily) alertMsg = `当日TRX累计将达 ${dailyTrxSum + order.baseAmount}`;
      else if (alertUsdtDaily) alertMsg = `当日USDT累计将达 ${dailyUsdtSum + order.baseAmount}`;
      else if (alertSingleTrx) alertMsg = `单笔TRX充值 ${order.baseAmount}`;
      else if (alertSingleUsdt) alertMsg = `单笔USDT充值 ${order.baseAmount}`;
      logger.warn(`用户 ${user.telegramId} 触发风控告警: ${alertMsg}`);
      for (const adminId of adminIds) {
        await botInstance.sendMessage(adminId, `⚠️ 用户 ${user.telegramId} 充值触发风控告警：${alertMsg}`);
      }
    }
    // ============================

    // 创建流水
    await BalanceLog.create({
      userId: user.id,
      amount: order.baseAmount,
      type: 'recharge',
      relatedId: txId,
      currency: currency,
      description: `充值 ${order.baseAmount} ${currency} (订单 ${order.orderNo})`
    }, { transaction });

    // 更新余额
    const [balance] = await Balance.findOrCreate({
      where: { userId: user.id },
      defaults: { balance: 0, usdtBalance: 0 },
      transaction
    });
    if (currency === 'TRX') {
      balance.balance = parseFloat(balance.balance) + parseFloat(order.baseAmount);
    } else {
      balance.usdtBalance = parseFloat(balance.usdtBalance) + parseFloat(order.baseAmount);
    }
    await balance.save({ transaction });

    // 更新订单
    order.status = 'completed';
    order.txHash = txId;
    await order.save({ transaction });

    await transaction.commit();

    // 加入无效交易集合，避免本次会话中再次处理
    invalidTxSet.add(txId);

    logger.info(`用户 ${user.telegramId} 充值 ${order.baseAmount} ${currency} 成功，订单 ${order.orderNo}`);

    // 发送通知
    if (botInstance) {
      try {
        const balanceText = currency === 'TRX'
          ? balance.balance.toFixed(2)
          : balance.usdtBalance.toFixed(2);
        await sendWithRetry(
          user.telegramId,
          `✅ 充值成功！您已增加 ${order.baseAmount} ${currency}。\n当前余额：${balanceText} ${currency}`,
          3, 1000
        );
      } catch (msgErr) {
        logger.error(`发送充值通知最终失败: ${msgErr.message}`);
      }
    }
  } catch (err) {
    if (transaction) await transaction.rollback();
    logger.error(`处理充值交易时出错: ${err.message}`, { tx, currency });
  }
}

async function scan() {
  try {
    await checkExpiredOrders();
    const tronWeb = new TronWeb({ fullHost: config.TRON_FULL_NODE });

    if (activeOrdersCount.TRX > 0) {
      try {
        const minTimestamp = lastScanTimestampTrx ? lastScanTimestampTrx + 1 : null;
        logger.debug(`[scan] 请求TRX交易, minTimestamp: ${minTimestamp}`);
        const trxTxs = await getRecentTransactions(
          config.PLATFORM_ADDRESS,
          'TransferContract',
          minTimestamp
        );
        
       trxTxs.forEach((tx, index) => {
  logger.debug(`  [${index}] txID: ${tx.txID}, block_timestamp: ${tx.block_timestamp}, 金额: ${tx.raw_data?.contract[0]?.parameter?.value?.amount / 1e6} TRX`);
});
        if (trxTxs.length > 0) {
          lastScanTimestampTrx = trxTxs[trxTxs.length - 1].block_timestamp;
          console.log(`[scan] 更新 lastScanTimestampTrx 为 ${lastScanTimestampTrx}`);
        }
        for (const tx of trxTxs) {
          const txId = tx.txID;
          if (invalidTxSet.has(txId)) {
            console.log(`[scan] 跳过已知无效交易: ${txId}`);
            continue;
          }
          await processRecharge(tx, 'TRX', tronWeb);
        }
      } catch (err) {
        logger.error(`扫描 TRX 交易时出错: ${err.message}`);
      }
    }

    if (activeOrdersCount.USDT > 0) {
      try {
        const minTimestamp = lastScanTimestampUsdt ? lastScanTimestampUsdt + 1 : null;
        console.log(`[scan] 请求USDT交易, minTimestamp: ${minTimestamp}`);
        const usdtTxs = await getUsdtTransactions(config.PLATFORM_ADDRESS, minTimestamp);
        logger.debug(`[scan] TRX: 获取到 ${trxTxs.length} 笔新交易`);
        usdtTxs.forEach((tx, index) => {
          console.log(`  [${index}] txID: ${tx.transaction_id}, block_timestamp: ${tx.block_timestamp}, 金额: ${tx.value / 1e6} USDT`);
        });
        if (usdtTxs.length > 0) {
          lastScanTimestampUsdt = usdtTxs[usdtTxs.length - 1].block_timestamp;
          console.log(`[scan] 更新 lastScanTimestampUsdt 为 ${lastScanTimestampUsdt}`);
        }
        for (const tx of usdtTxs) {
          const txId = tx.transaction_id;
          if (invalidTxSet.has(txId)) {
            console.log(`[scan] 跳过已知无效交易: ${txId}`);
            continue;
          }
          await processRecharge(tx, 'USDT', tronWeb);
        }
      } catch (err) {
        logger.error(`扫描 USDT 交易时出错: ${err.message}`);
      }
    }

    consecutiveErrors = 0;
    await removeOrder();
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
      logger.error('共享扫描器错误:', err);
    }
  }
}

async function initScanner(bot) {
  botInstance = bot;
  // 初始化时间戳为当前时间，忽略历史交易
  lastScanTimestampTrx = Date.now();
  lastScanTimestampUsdt = Date.now();

  await refreshActiveCount();
  if (activeOrdersCount.TRX > 0 || activeOrdersCount.USDT > 0) {
    scanInterval = setInterval(scan, 2000);
    logger.info(`初始化时发现活跃订单 (TRX:${activeOrdersCount.TRX}, USDT:${activeOrdersCount.USDT})，扫描器启动（间隔2秒）`);
  } else {
    logger.info('初始化时无活跃订单，扫描器未启动');
  }
}

function stopScanner() {
  if (scanInterval) {
    clearInterval(scanInterval);
    scanInterval = null;
    logger.info('共享扫描器已停止');
  }
}

module.exports = {
  initScanner,
  addOrder,
  removeOrder,
  stopScanner
};