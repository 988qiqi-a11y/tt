module.exports = (sequelize, DataTypes) => {
  return sequelize.define('Violation', {
    sellerAddress: DataTypes.STRING,
    orderId: DataTypes.STRING,
    violationType: DataTypes.ENUM('early_undelegate'),
    txHash: DataTypes.STRING,
    detectedAt: DataTypes.DATE,
    status: DataTypes.ENUM('pending', 'confirmed', 'resolved'),
    note: DataTypes.TEXT
  });
};