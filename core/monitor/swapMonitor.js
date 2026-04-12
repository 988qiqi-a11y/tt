const config = require('../../config/config');
const logger = require('../../utils/logger');
const { getUsdtTransactions } = require('../../tron/query');
const { getTrxUsdtRate } = require('../../utils/exchangeRate');
const { sendTrx } = require('../../tron/wallet');
const { sequelize, BalanceLog } = require('../../database');
const TronWeb = require('tronweb');

const MONITOR_ADDRESS = config.SWAP_MONITOR_ADDRESS;
const PAYMENT_ADDRESS = config.SWAP_PAYMENT_ADDRESS;

let scanInterval = null;
let lastScanTimestamp = null;
let consecutiveErrors = 0;
const MAX_CONSECUTIVE_ERRORS = 5;
let botInstance = null;

const adminIds = config.ADMIN_IDS ? config.ADMIN_IDS.split(',').map(id => id.trim()) : [];

// 固定手续费 (TRX)
const SWAP_FEE = 0.1;

async function processSwap(tx) {
  const txId = tx.transaction_id;
  const transaction = await sequelize.transaction();

  try {
    // 检查是否已处理
    const existing = await BalanceLog.findOne({
      where: { relatedId: txId, type: 'swap' },
      transaction
    });
    if (existing) {
      logger.debug(`兑换交易 ${txId} 已处理，跳过`);
      await transaction.rollback();
      return;
    }

    // 解析金额和地址
    const usdtAmount = parseFloat(tx.value) / 1e6;
    const fromAddress = tx.from;
    logger.info(`检测到USDT入账: ${usdtAmount} USDT 来自 ${fromAddress}`);

    // 获取实时汇率 (rate 含义: 1 TRX = rate USDT)
    const rate = await getTrxUsdtRate();
    // 计算用户应得的 TRX: usdtAmount / rate - 手续费
    const trxToSend = usdtAmount / rate - SWAP_FEE;

    if (trxToSend <= 0) {
      logger.error(`计算出的应付TRX为负数或零 (${trxToSend})，可能费率或手续费设置不当`);
      await transaction.rollback();
      for (const adminId of adminIds) {
        try { await botInstance.sendMessage(adminId, `🚨 兑换计算异常：交易 ${txId}，USDT ${usdtAmount}，应付TRX ${trxToSend}`); } catch (e) {}
      }
      return;
    }

    // 检查支付地址余额
    const tronWeb = new TronWeb({ fullHost: config.TRON_FULL_NODE });
    const balance = await tronWeb.trx.getBalance(PAYMENT_ADDRESS);
    const balanceTrx = balance / 1e6;
    if (balanceTrx < trxToSend) {
      logger.error(`支付地址余额不足: 需 ${trxToSend.toFixed(2)} TRX，实有 ${balanceTrx.toFixed(2)} TRX`);
      await transaction.rollback();
      for (const adminId of adminIds) {
        try { await botInstance.sendMessage(adminId, `🚨 支付地址余额不足！需支付 ${trxToSend.toFixed(2)} TRX`); } catch (e) {}
      }
      return;
    }

    // 执行TRX转账
    let sendTxId;
    try {
      sendTxId = await sendTrx(fromAddress, trxToSend);
    } catch (err) {
      logger.error(`TRX转账失败: ${err.message}`);
      await transaction.rollback();
      for (const adminId of adminIds) {
        try { await botInstance.sendMessage(adminId, `🚨 TRX转账失败！交易：${txId}，错误：${err.message}`); } catch (e) {}
      }
      return;
    }

    // 记录流水
    await BalanceLog.create({
      userId: null,
      amount: trxToSend,
      type: 'swap',
      relatedId: txId,
      description: `USDT兑换TRX: ${usdtAmount} USDT → ${trxToSend.toFixed(2)} TRX`,
      currency: 'TRX'
    }, { transaction });

    await transaction.commit();

    logger.info(`兑换成功: ${usdtAmount} USDT → ${trxToSend.toFixed(2)} TRX，用户 ${fromAddress}`);

    // 通知管理员
    for (const adminId of adminIds) {
      try {
        await botInstance.sendMessage(adminId,
          `✅ 兑换成功\n用户地址：${fromAddress}\nUSDT: ${usdtAmount}\nTRX: ${trxToSend.toFixed(2)}\n交易：${sendTxId}`);
      } catch (e) {}
    }

    // 可选：通知用户（如果地址被绑定）
    // 这里可添加根据地址查找用户并发送通知的逻辑，但非必需

  } catch (err) {
    await transaction.rollback();
    logger.error(`处理兑换交易时出错: ${err.message}`, { tx });
    for (const adminId of adminIds) {
      try { await botInstance.sendMessage(adminId, `🚨 兑换处理异常\n交易：${txId}\n错误：${err.message}`); } catch (e) {}
    }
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
        await processSwap(tx);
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
      logger.error('兑换监控扫描器错误:', err);
    }
  }
}

function startSwapMonitor(bot) {
  if (scanInterval) return;
  botInstance = bot;
  // 从当前时间开始监控，忽略历史交易
  lastScanTimestamp = Date.now();
  scanInterval = setInterval(scan, 2000);
  logger.info('兑换监控扫描器已启动（间隔2秒），从当前时间开始监控');
}

function stopSwapMonitor() {
  if (scanInterval) {
    clearInterval(scanInterval);
    scanInterval = null;
    logger.info('兑换监控扫描器已停止');
  }
}

module.exports = { startSwapMonitor, stopSwapMonitor };