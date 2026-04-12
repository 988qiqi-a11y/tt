const axios = require('axios');
const crypto = require('crypto');
const config = require('../config/config');

// 测试网使用 nile.catfee.io，主网使用 api.catfee.io
const BASE_URL = 'https://nile.catfee.io';

function generateTimestamp() {
    return new Date().toISOString();
}

function buildRequestPath(path, queryParams) {
    if (!queryParams || Object.keys(queryParams).length === 0) {
        return path;
    }
    const queryString = new URLSearchParams(queryParams).toString();
    return `${path}?${queryString}`;
}

function generateSignature(timestamp, method, requestPath) {
    const signString = timestamp + method + requestPath;
    return crypto.createHmac('sha256', config.CATFEE_API_SECRET)
                 .update(signString)
                 .digest('base64');
}

/**
 * 单次能量购买（原有功能）
 */
async function createOrder(receiver, quantity, duration = '1h') {
    const method = 'POST';
    const path = '/v1/order';
    const queryParams = {
        quantity: quantity.toString(),
        receiver,
        duration
    };
    const timestamp = generateTimestamp();
    const requestPath = buildRequestPath(path, queryParams);
    const signature = generateSignature(timestamp, method, requestPath);
    const url = BASE_URL + requestPath;

    try {
        const response = await axios({
            url,
            method,
            headers: {
                'Content-Type': 'application/json',
                'CF-ACCESS-KEY': config.CATFEE_API_KEY,
                'CF-ACCESS-SIGN': signature,
                'CF-ACCESS-TIMESTAMP': timestamp,
            }
        });
        return response.data;
    } catch (error) {
        console.error('CatFee API error:', error.response?.data || error.message);
        throw error;
    }
}

/**
 * 开通基础版地址（用于笔数套餐）
 * @param {string} address 目标地址
 * @param {number} totalEnergy 总能量配额（笔数 × 65000）
 * @param {number|null} expiredAt 过期时间戳（毫秒），可选
 * @returns {Promise<Object>} CatFee 响应
 */
async function createBasicOrder(address, totalEnergy, expiredAt = null) {
    const method = 'POST';
    const path = '/v1/mate/open/basic';
    const queryParams = {
        address,
        quota_mode: 'ENERGY_QUOTA',
        quota_count: totalEnergy.toString(),
        is_auto_closable: 'false'
    };
    if (expiredAt) {
        queryParams.expired_at = expiredAt; // 毫秒时间戳
    }
    const timestamp = generateTimestamp();
    const requestPath = buildRequestPath(path, queryParams);
    const signature = generateSignature(timestamp, method, requestPath);
    const url = BASE_URL + requestPath;

    try {
        const response = await axios({
            url,
            method,
            headers: {
                'Content-Type': 'application/json',
                'CF-ACCESS-KEY': config.CATFEE_API_KEY,
                'CF-ACCESS-SIGN': signature,
                'CF-ACCESS-TIMESTAMP': timestamp,
            }
        });
        return response.data;
    } catch (error) {
        console.error('CatFee createBasicOrder error:', error.response?.data || error.message);
        throw error;
    }
}

/**
 * 查询基础版地址信息（获取已使用能量次数）
 * @param {string} address 目标地址
 * @returns {Promise<{used_quantity: number, quota_count: number, ...}>}
 */
async function getBasicOrderInfo(address) {
    const method = 'GET';
    const path = `/v1/mate/open/basic/${address}`;
    const queryParams = {};
    const timestamp = generateTimestamp();
    const requestPath = buildRequestPath(path, queryParams);
    const signature = generateSignature(timestamp, method, requestPath);
    const url = BASE_URL + requestPath;

    try {
        const response = await axios({
            url,
            method,
            headers: {
                'Content-Type': 'application/json',
                'CF-ACCESS-KEY': config.CATFEE_API_KEY,
                'CF-ACCESS-SIGN': signature,
                'CF-ACCESS-TIMESTAMP': timestamp,
            }
        });
        return response.data;
    } catch (error) {
        console.error('CatFee getBasicOrderInfo error:', error.response?.data || error.message);
        throw error;
    }
}

/**
 * 增加基础版地址配额（续费笔数）
 * @param {string} address 目标地址
 * @param {number} incrementEnergy 增加的能量配额（笔数 × 65000）
 * @returns {Promise<Object>}
 */
async function increaseQuota(address, incrementEnergy) {
    const method = 'PATCH';
    const path = `/v1/mate/open/basic/${address}/quota/increment`;
    const queryParams = {
        increment: incrementEnergy.toString()
    };
    const timestamp = generateTimestamp();
    const requestPath = buildRequestPath(path, queryParams);
    const signature = generateSignature(timestamp, method, requestPath);
    const url = BASE_URL + requestPath;

    try {
        const response = await axios({
            url,
            method,
            headers: {
                'Content-Type': 'application/json',
                'CF-ACCESS-KEY': config.CATFEE_API_KEY,
                'CF-ACCESS-SIGN': signature,
                'CF-ACCESS-TIMESTAMP': timestamp,
            }
        });
        return response.data;
    } catch (error) {
        console.error('CatFee increaseQuota error:', error.response?.data || error.message);
        throw error;
    }
}

/**
 * 关闭基础版地址（停用套餐）
 * @param {string} address 目标地址
 * @returns {Promise<Object>}
 */
async function disableBasicOrder(address) {
    const method = 'DELETE';
    const path = `/v1/mate/open/basic/${address}`;
    const timestamp = generateTimestamp();
    const requestPath = path;
    const signature = generateSignature(timestamp, method, requestPath);
    const url = BASE_URL + requestPath;

    try {
        const response = await axios({
            url,
            method,
            headers: {
                'Content-Type': 'application/json',
                'CF-ACCESS-KEY': config.CATFEE_API_KEY,
                'CF-ACCESS-SIGN': signature,
                'CF-ACCESS-TIMESTAMP': timestamp,
            }
        });
        return response.data;
    } catch (error) {
        console.error('CatFee disableBasicOrder error:', error.response?.data || error.message);
        throw error;
    }
}

module.exports = {
    createOrder,
    createBasicOrder,
    getBasicOrderInfo,
    increaseQuota,
    disableBasicOrder
};