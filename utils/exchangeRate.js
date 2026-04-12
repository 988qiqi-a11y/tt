const axios = require('axios');
const logger = require('./logger');

let cachedRate = null;
let lastFetchTime = 0;
const CACHE_TTL = 10 * 1000; // 10秒缓存

const SOURCES = [
  { 
    name: 'Binance', 
    url: 'https://api.binance.com/api/v3/ticker/price?symbol=TRXUSDT', 
    parser: (res) => parseFloat(res.data.price) // 1 TRX = ? USDT
  },
  { 
    name: 'OKX', 
    url: 'https://www.okx.com/api/v5/market/ticker?instId=TRX-USDT', 
    parser: (res) => parseFloat(res.data.data[0].last) // 1 TRX = ? USDT
  },
];

async function fetchRate() {
  for (const source of SOURCES) {
    try {
      const res = await axios.get(source.url, { timeout: 3000 });
      const rate = source.parser(res);
      if (rate && rate > 0) {
        logger.info(`汇率获取成功（${source.name}）: 1 TRX = ${rate} USDT`);
        return rate;
      }
    } catch (err) {
      logger.warn(`汇率源 ${source.name} 失败: ${err.message}`);
    }
  }
  throw new Error('所有汇率源均不可用');
}

/**
 * 获取原始汇率（1 TRX = ? USDT）
 */
async function getTrxUsdtRate() {
  if (cachedRate && Date.now() - lastFetchTime < CACHE_TTL) {
    return cachedRate;
  }
  cachedRate = await fetchRate();
  lastFetchTime = Date.now();
  return cachedRate;
}

/**
 * 根据 USDT 数量计算实际可得的 TRX（扣除固定手续费 0.1 TRX）
 * @param {number} usdtAmount 
 * @returns {Promise<number>} 实际可得的 TRX（保留两位小数）
 */
async function getTrxFromUsdt(usdtAmount) {
  const rate = await getTrxUsdtRate(); // 1 TRX = rate USDT
  const raw = usdtAmount / rate;       // 应得 TRX（未扣手续费）
  const result = raw - 0.1;             // 扣除 0.1 TRX 手续费
  return Math.max(0, parseFloat(result.toFixed(2)));
}

module.exports = { getTrxUsdtRate, getTrxFromUsdt };