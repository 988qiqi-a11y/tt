const axios = require('axios');
const crypto = require('crypto');

// ====== 请修改以下三个配置项 ======
const API_KEY = '819af3cd-a396-4583-986f-f8ba94b7db0e';            // 替换为您的实际 API Key
const API_SECRET = '892c060da48df28d99d1cbf13a716844';      // 替换为您的实际 API Secret
const BASE_URL = 'https://nile.catfee.io'; // 测试网使用 nile.catfee.io，主网使用 api.catfee.io
// =================================

// 生成当前 UTC 时间戳（ISO 8601 格式）
function generateTimestamp() {
    return new Date().toISOString();
}

// 构建包含查询参数的请求路径
function buildRequestPath(path, queryParams) {
    if (!queryParams || Object.keys(queryParams).length === 0) {
        return path;
    }
    const queryString = new URLSearchParams(queryParams).toString();
    return `${path}?${queryString}`;
}

// 使用 HMAC-SHA256 生成签名
function generateSignature(timestamp, method, requestPath) {
    const signString = timestamp + method + requestPath;
    return crypto.createHmac('sha256', API_SECRET)
                 .update(signString)
                 .digest('base64');
}

// 发送 HTTP 请求
async function createRequest(url, method, timestamp, signature) {
    const headers = {
        'Content-Type': 'application/json',
        'CF-ACCESS-KEY': API_KEY,
        'CF-ACCESS-SIGN': signature,
        'CF-ACCESS-TIMESTAMP': timestamp
    };

    try {
        const response = await axios({
            url,
            method,
            headers,
        });
        return response.data;
    } catch (error) {
        console.error('Error: ', error.response ? error.response.data : error.message);
        throw error;
    }
}

async function main() {
    const method = 'POST'; // 根据接口要求，创建订单通常为 POST
    const path = '/v1/order';

    // 设置请求参数（请将 receiver 替换为您的 TRON 地址）
    const queryParams = {
        quantity: '65000',                 // 能量数量，最小 65000
        receiver: 'TQjMnNLky6HMUw8nVqpmSPhJezQw5UNA2n', // 替换为您的接收地址
        duration: '1h'                     // 租期，例如 1h
    };

    // 生成请求头所需数据
    const timestamp = generateTimestamp();
    const requestPath = buildRequestPath(path, queryParams);
    const signature = generateSignature(timestamp, method, requestPath);

    // 完整请求 URL
    const url = BASE_URL + requestPath;

    console.log('请求 URL:', url);
    console.log('时间戳:', timestamp);
    console.log('签名:', signature);

    // 发送请求
    try {
        const response = await createRequest(url, method, timestamp, signature);
        console.log('响应数据:', response);
    } catch (error) {
        console.error('请求失败', error);
    }
}

// 执行
main();