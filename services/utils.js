// services/utils.js
const TonWeb = require('tonweb');
const { mnemonicToKeyPair } = require('tonweb-mnemonic');

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * 余额查询（多端点 + 重试）
 */
async function getBalanceWithRetry(address, apiKey, retries = 5, delay = 3000) {
  const endpoints = [
    `https://toncenter.com/api/v2/getAddressBalance?address=${address}`,
    `https://ton.api.com/getAddressBalance?address=${address}`, // 备用
  ];
  for (const endpoint of endpoints) {
    for (let i = 0; i < retries; i++) {
      try {
        const response = await fetch(endpoint, {
          headers: apiKey ? { 'X-API-Key': apiKey } : {}
        });
        const data = await response.json();
        if (data.ok && data.result !== undefined) {
          return new TonWeb.utils.BN(data.result);
        }
      } catch (e) {
        console.log(`⏳ 余额查询第 ${i+1} 次失败 (${endpoint})，${delay/1000}秒后重试...`);
      }
      await sleep(delay);
    }
  }
  throw new Error('所有节点余额查询失败');
}

/**
 * 发送TON交易（带seqno重试）
 */
async function sendTransactionWithRetry(wallet, transfer, maxRetries = 3) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const result = await transfer.send();
      return result;
    } catch (err) {
      console.log(`⏳ 交易发送失败 (${i+1}/${maxRetries}): ${err.message}`);
      if (i === maxRetries - 1) throw err;
      // 重新获取 seqno 并重试（简化：直接重试，seqno 变化由外层处理）
      await sleep(5000);
    }
  }
}

/**
 * 发送TON交易（核心函数）
 * @param {string} toAddress 接收地址
 * @param {string} amountNano 金额（nanoTON）
 * @param {string} payloadBase64 payload
 * @param {string} targetUsername 目标用户名（用于错误信息）
 * @param {string} mnemonic 钱包助记词
 * @param {string} apiKey TON Center API Key
 * @returns {Promise<string>} 返回 'success' 表示交易已广播（成功）
 */
async function sendTonTransaction(toAddress, amountNano, payloadBase64, targetUsername, mnemonic, apiKey) {
  console.log(`🔍 发送交易: 目标用户=${targetUsername}, 金额=${amountNano} nanoTON`);

  // 检查必要参数
  if (!mnemonic) {
    throw new Error('钱包助记词未配置 (TON_WALLET_MNEMONIC)');
  }
  if (!apiKey) {
    console.warn('⚠️ TONCENTER_API_KEY 未配置，余额查询可能失败');
  }

  const tonweb = new TonWeb(new TonWeb.HttpProvider('https://toncenter.com/api/v2/jsonRPC', {
    apiKey: apiKey
  }));

  const keyPair = await mnemonicToKeyPair(mnemonic.split(' '));

  // 使用 v4R2 钱包（兼容性更好）
  const WalletClass = tonweb.wallet.all.v4R2;
  const wallet = new WalletClass(tonweb.provider, {
    publicKey: keyPair.publicKey,
    wc: 0
  });
  const walletAddress = await wallet.getAddress();
  const friendlyAddress = walletAddress.toString(true, true, false);
  console.log(`💰 机器人钱包地址: ${friendlyAddress}`);

  // 查询余额
  const balanceBN = await getBalanceWithRetry(friendlyAddress, apiKey);
  const amountBN = new TonWeb.utils.BN(amountNano);
  const feeBN = new TonWeb.utils.BN('5000000'); // 0.005 TON
  const requiredBN = amountBN.add(feeBN);

  console.log(`💰 当前余额: ${TonWeb.utils.fromNano(balanceBN)} TON`);
  console.log(`💰 所需金额: ${TonWeb.utils.fromNano(requiredBN)} TON (含手续费)`);

  if (balanceBN.lt(requiredBN)) {
    throw new Error(`余额不足，无法为 ${targetUsername} 购买。需要 ${TonWeb.utils.fromNano(requiredBN)} TON，当前余额 ${TonWeb.utils.fromNano(balanceBN)} TON`);
  }

  // 获取 seqno
  let seqno = 0;
  try {
    seqno = await wallet.methods.seqno().call() || 0;
  } catch (e) {
    console.log(`⚠️ 获取 seqno 失败，使用默认值 0`);
  }
  console.log(`🔢 当前 seqno: ${seqno}`);

  // 构造 payload cell
  const payloadBytes = TonWeb.utils.base64ToBytes(payloadBase64);
  const payloadCell = TonWeb.boc.Cell.oneFromBoc(payloadBytes);

  // 构造交易对象
  const transfer = wallet.methods.transfer({
    secretKey: keyPair.secretKey,
    toAddress: toAddress,
    amount: amountNano,
    seqno: seqno,
    payload: payloadCell,
    sendMode: 3,
  });

  console.log('⏳ 正在广播交易...');
  const result = await sendTransactionWithRetry(wallet, transfer);
  console.log('✅ 交易已广播，结果:', result);

  // 注意：result 通常是 { '@type': 'ok' }，不包含哈希，直接返回字符串以便存储
  return 'success';
}

module.exports = {
  sleep,
  getBalanceWithRetry,
  sendTransactionWithRetry,
  sendTonTransaction
};