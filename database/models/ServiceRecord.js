module.exports = (sequelize, DataTypes) => {
  return sequelize.define('ServiceRecord', {
    orderNo: {
      type: DataTypes.STRING(64),
      allowNull: false,
      references: { model: 'ServiceOrders', key: 'orderNo' }
    },
    username: {
      type: DataTypes.STRING(64),
      allowNull: false
    },
    serviceType: {
      type: DataTypes.ENUM('premium_3', 'premium_6', 'premium_12', 'stars'),
      allowNull: false
    },
    quantity: {
      type: DataTypes.INTEGER,
      allowNull: false,
      comment: '星星数量（会员时为1）'
    },
    fragmentTxId: {
      type: DataTypes.STRING(128),
      allowNull: true
    },
    status: {
      type: DataTypes.ENUM('success', 'failed'),
      defaultValue: 'success'
    },
    failReason: {
      type: DataTypes.STRING,
      allowNull: true
    },
    activatedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    expiresAt: {
      type: DataTypes.DATE,
      allowNull: true
    }
  });
};