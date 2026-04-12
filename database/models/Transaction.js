module.exports = (sequelize, DataTypes) => {
  return sequelize.define('Transaction', {
    txHash: { type: DataTypes.STRING, unique: true },
    type: DataTypes.ENUM('payment', 'delegate', 'undelegate', 'settlement'),
    fromAddress: DataTypes.STRING,
    toAddress: DataTypes.STRING,
    amount: DataTypes.DECIMAL(10,2),
    energyAmount: DataTypes.BIGINT,
    orderId: DataTypes.STRING,
    status: DataTypes.ENUM('pending', 'confirmed', 'failed'),
    memo: DataTypes.STRING,
    blockNumber: DataTypes.INTEGER,
    timestamp: DataTypes.DATE
  });
};