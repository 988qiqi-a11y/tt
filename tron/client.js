const TronWeb = require('tronweb');
const config = require('../config/config');

console.log('=== 环境变量调试 ===');
console.log('config.TRON_FULL_NODE =', config.TRON_FULL_NODE);
console.log('process.env.TRON_FULL_NODE =', process.env.TRON_FULL_NODE);
console.log('config.TRON_PRIVATE_KEY exists?', !!config.TRON_PRIVATE_KEY);
console.log('===================');

// 使用传统初始化方式（兼容性更好）
const fullNode = config.TRON_FULL_NODE || 'https://api.trongrid.io';
const solidityNode = fullNode;
const eventServer = fullNode;

const tronWeb = new TronWeb(
  fullNode,
  solidityNode,
  eventServer,
  config.TRON_PRIVATE_KEY
);

module.exports = tronWeb;