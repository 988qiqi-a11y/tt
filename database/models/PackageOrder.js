module.exports = (sequelize, DataTypes) => {
  return sequelize.define('PackageOrder', {
    orderNo: {
      type: DataTypes.STRING(64),
      unique: true,
      allowNull: false,
      comment: '订单号 PKG-时间戳-随机'
    },
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'Users', key: 'id' }
    },
    addressId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'Addresses', key: 'id' }
    },
    targetAddress: {
      type: DataTypes.STRING(64),
      allowNull: true,
      comment: '接收能量的地址（冗余）'
    },
    totalDays: {
      type: DataTypes.INTEGER,
      allowNull: false,
      comment: '套餐总天数'
    },
    totalUnits: {
      type: DataTypes.INTEGER,
      allowNull: false,
      comment: '套餐总笔数'
    },
    unitPrice: {
      type: DataTypes.DECIMAL(20, 6),
      allowNull: false,
      defaultValue: 2.3,
      comment: '单笔价格 (TRX)'
    },
    dailyFee: {
      type: DataTypes.DECIMAL(20, 6),
      allowNull: false,
      defaultValue: 7,
      comment: '每日订阅费 (TRX)'
    },
    totalAmount: {
      type: DataTypes.DECIMAL(20, 6),
      allowNull: false,
      comment: '预付总额'
    },
    currency: {
      type: DataTypes.ENUM('TRX', 'USDT'),
      allowNull: false,
      defaultValue: 'TRX',
      comment: '支付币种'
    },
    remainingUnits: {
      type: DataTypes.INTEGER,
      allowNull: false,
      comment: '剩余笔数'
    },
    remainingDays: {
      type: DataTypes.INTEGER,
      allowNull: false,
      comment: '剩余天数'
    },
    lastUsedQuantity: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      comment: '上次记录的 CatFee used_quantity'
    },
    status: {
      type: DataTypes.ENUM('active', 'expired', 'refunded', 'pending_address', 'pending_choice'),
      defaultValue: 'pending_address',
      comment: '套餐状态'
    },
    catfeeQuotaId: {
      type: DataTypes.STRING(128),
      allowNull: true,
      comment: 'CatFee 返回的订阅ID'
    },
    expiredAt: {
      type: DataTypes.DATE,
      allowNull: true,
      comment: 'pending_choice 状态的超时时间'
    }
  });
};