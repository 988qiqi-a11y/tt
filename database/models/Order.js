module.exports = (sequelize, DataTypes) => {
  return sequelize.define('Order', {
    orderId: { type: DataTypes.STRING, unique: true },
    sellerId: DataTypes.INTEGER,
    buyerId: DataTypes.INTEGER,
    pricePerUnit: DataTypes.DECIMAL(10,2),
    totalUnits: DataTypes.INTEGER,
    remainingUnits: DataTypes.INTEGER,
    status: {
      type: DataTypes.ENUM(
        'pending_seller_delegate',
        'active',
        'partially_matched',
        'completed',
        'cancelled',
        'violation'
      )
    },
    sellerDelegated: DataTypes.BOOLEAN,
    sellerDelegateTx: DataTypes.STRING,
    sellerDelegateAmount: DataTypes.BIGINT,
    lockExpiresAt: DataTypes.DATE,
  });
};