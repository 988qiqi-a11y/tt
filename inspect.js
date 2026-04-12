const TronWeb = require('tronweb');

const privateKey = '522bf965a9bd907685d428a64bc191777b1c29bdd86b86af235e852adb7c05cb';
const fromAddress = 'THEC3ZfLAE1g99QSdvDKX5cPWTm2bHerFA';
const toAddress = 'TQjMnNLky6HMUw8nVqpmSPhJezQw5UNA2n';
const trxAmount = 1; // 1 TRX ≈ 10.4 能量

async function testRawDelegate() {
  console.log('1. 初始化 TronWeb...');
  const tronWeb = new TronWeb({
    fullHost: 'https://api.trongrid.io',
    privateKey: privateKey,
  });

  console.log(`2. 构建委托交易: 从 ${fromAddress} 委托 ${trxAmount} TRX 能量给 ${toAddress}`);
  try {
    const tradeobj = await tronWeb.transactionBuilder.delegateResource(
      trxAmount,
      toAddress,
      'ENERGY',
      fromAddress,
      false,
      0
    );

    console.log('3. 交易构建成功，准备签名...');
    const signedTx = await tronWeb.trx.sign(tradeobj);
    console.log('4. 签名成功，准备广播...');

    const receipt = await tronWeb.trx.sendRawTransaction(signedTx);
    console.log('5. 广播回执:', receipt);

    if (receipt.result) {
      console.log('✅✅✅ 委托成功！交易哈希:', receipt.txid);
    } else {
      console.log('❌❌❌ 委托失败，回执:', receipt);
    }
  } catch (error) {
    console.log('❌❌❌ 捕获到异常');
    console.log('错误名称:', error.name);
    console.log('错误消息:', error.message);
    try {
      console.log('完整错误:', JSON.stringify(error, Object.getOwnPropertyNames(error), 2));
    } catch (e) {}
  }
}

testRawDelegate();