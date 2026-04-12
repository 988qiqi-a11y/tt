module.exports = (sequelize, DataTypes) => {
  return sequelize.define('RechargeOrder', {
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'Users', key: 'id' }
    },
    orderNo: {
      type: DataTypes.STRING(32),
      unique: true,
      allowNull: false
    },
    baseAmount: {
      type: DataTypes.DECIMAL(20, 6),
      allowNull: false,
      comment: '整数部分金额'
    },
    tailAmount: {
      type: DataTypes.DECIMAL(10, 6),
      allowNull: false,
      comment: '尾数（如0.01）'
    },
    totalAmount: {
      type: DataTypes.DECIMAL(20, 6),
      allowNull: false,
      comment: '应付总额 = base + tail'
    },
    currency: {
      type: DataTypes.STRING(10),
      defaultValue: 'TRX',
      comment: '币种：TRX/USDT'
    },
    status: {
      type: DataTypes.ENUM('pending', 'completed', 'expired'),
      defaultValue: 'pending'
    },
    expiresAt: {
      type: DataTypes.DATE,
      allowNull: false
    },
    txHash: {
      type: DataTypes.STRING(64),
      allowNull: true
    }
  });
};