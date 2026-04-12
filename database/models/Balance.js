module.exports = (sequelize, DataTypes) => {
  return sequelize.define('Balance', {
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      unique: true,
      references: { model: 'Users', key: 'id' }
    },
    balance: {
      type: DataTypes.DECIMAL(20, 6),
      defaultValue: 0,
      allowNull: false,
      comment: 'TRX余额'
    },
    usdtBalance: {
      type: DataTypes.DECIMAL(20, 6),
      defaultValue: 0,
      allowNull: false,
      comment: 'USDT余额'
    }
  });
};