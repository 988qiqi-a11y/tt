module.exports = (sequelize, DataTypes) => {
  return sequelize.define('EnergyInventory', {
    orderId: DataTypes.STRING,
    sellerAddress: DataTypes.STRING,
    totalEnergy: DataTypes.BIGINT,
    usedEnergy: DataTypes.BIGINT,
    availableEnergy: DataTypes.BIGINT,
    status: {
      type: DataTypes.ENUM(
        'available',
        'leased',
        'recovering',
        'exhausted'
      )
    },
    leasedTo: DataTypes.STRING,
    leaseExpiresAt: DataTypes.DATE,
    recoverAt: DataTypes.DATE,
  });
};