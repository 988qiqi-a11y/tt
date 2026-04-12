module.exports = (sequelize, DataTypes) => {
  return sequelize.define('ServiceOrder', {
    orderNo: {
      type: DataTypes.STRING(64),
      unique: true,
      allowNull: false
    },
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'Users', key: 'id' }
    },
    serviceType: {
      type: DataTypes.ENUM('premium_3', 'premium_6', 'premium_12', 'stars'),
      allowNull: false
    },
    unitPrice: {
      type: DataTypes.DECIMAL(10,2),
      allowNull: false
    },
    quantity: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    totalPrice: {
      type: DataTypes.DECIMAL(20,6),
      allowNull: false
    },
    usernames: {
      type: DataTypes.JSON,
      allowNull: true,
      comment: '有效用户名数组，每个对象包含 username 和 nickname（可为空）'
    },
    invalidUsernames: {
      type: DataTypes.JSON,
      allowNull: true,
      comment: '无效用户名数组'
    },
    status: {
      type: DataTypes.ENUM('pending', 'paid', 'expired', 'failed', 'partial'),
      defaultValue: 'pending'
    },
    paymentMethod: {
      type: DataTypes.ENUM('usdt', 'balance'),
      allowNull: true
    },
    txHash: {
      type: DataTypes.STRING(64),
      allowNull: true
    },
    expiredAt: {
      type: DataTypes.DATE,
      allowNull: false
    }
  });
};