const tronWeb = require('./client');
const axios = require('axios');
const config = require('../config/config');

// 带重试的 axios 请求
async function requestWithRetry(url, params, headers, retries = 3, delay = 1000) {
  for (let i = 0; i < retries; i++) {
    try {
      const response = await axios.get(url, { params, headers });
      return response.data;
    } catch (error) {
      if (i === retries - 1) throw error;
      const isRetryable = error.code === 'ECONNRESET' || error.code === 'ETIMEDOUT' || error.response?.status >= 500;
      if (isRetryable) {
        await new Promise(resolve => setTimeout(resolve, delay * Math.pow(2, i)));
        continue;
      }
      throw error;
    }
  }
}

async function getTransactionInfo(txHash) {
  return await tronWeb.trx.getTransactionInfo(txHash);
}

async function getAccountResource(address) {
  return await tronWeb.trx.getAccountResources(address);
}

async function getRecentTransactions(address, contractType, minTimestamp) {
  const url = `${config.TRON_FULL_NODE}/v1/accounts/${address}/transactions`;
  const params = { 
    only_confirmed: true, 
    limit: 50,
    order_by: 'block_timestamp,asc'
  };
  if (contractType) params.contract_type = contractType;
  if (minTimestamp) params.min_timestamp = minTimestamp;
  const headers = {};
  if (config.TRONGRID_API_KEY) {
    headers['TRON-PRO-API-KEY'] = config.TRONGRID_API_KEY;
  }
  const data = await requestWithRetry(url, params, headers);
  return data.data || [];
}

async function getUsdtTransactions(address, minTimestamp) {
  const url = `${config.TRON_FULL_NODE}/v1/accounts/${address}/transactions/trc20`;
  const params = {
    only_confirmed: true,
    limit: 50,
    order_by: 'block_timestamp,asc',
    contract_address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
  };
  if (minTimestamp) params.min_timestamp = minTimestamp;
  const headers = {};
  if (config.TRONGRID_API_KEY) {
    headers['TRON-PRO-API-KEY'] = config.TRONGRID_API_KEY;
  }
  const data = await requestWithRetry(url, params, headers);
  return data.data || [];
}

async function getAccountTransactions(address, contractType) {
  return getRecentTransactions(address, contractType);
}

module.exports = { 
  getTransactionInfo, 
  getAccountResource, 
  getRecentTransactions, 
  getUsdtTransactions,
  getAccountTransactions 
};