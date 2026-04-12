const tronWeb = require('./client');
const { PLATFORM_ADDRESS } = require('../config/config');

async function sendTrx(toAddress, amount) {
  const tx = await tronWeb.transactionBuilder.sendTrx(
    toAddress,
    tronWeb.toSun(amount),
    PLATFORM_ADDRESS
  );
  const signedTx = await tronWeb.trx.sign(tx);
  const receipt = await tronWeb.trx.sendRawTransaction(signedTx);
  if (receipt.result) {
    return receipt.txid;
  } else {
    throw new Error('Send TRX failed');
  }
}

module.exports = { sendTrx };