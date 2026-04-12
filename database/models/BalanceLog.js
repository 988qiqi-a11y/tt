module.exports = (sequelize, DataTypes) => {
  return sequelize.define('BalanceLog', {
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'Users', key: 'id' }
    },
    amount: {
      type: DataTypes.DECIMAL(20, 6),
      allowNull: false
    },
    type: {
      type: DataTypes.STRING(50),   // 改为字符串类型，可存储任意值
      allowNull: false
    },
    relatedId: {
      type: DataTypes.STRING,
      comment: '关联ID，如订单号、交易哈希等'
    },
    description: {
      type: DataTypes.STRING
    },
    currency: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: 'TRX',
      comment: '币种 TRX/USDT'
    }
  });
};