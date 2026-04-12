module.exports = (sequelize, DataTypes) => {
  return sequelize.define('User', {
    telegramId: { type: DataTypes.STRING, unique: true },
    tronAddress: { type: DataTypes.STRING },
    registeredAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    status: { type: DataTypes.ENUM('active', 'banned'), defaultValue: 'active' },
    violationCount: { type: DataTypes.INTEGER, defaultValue: 0 },
    dailyBuyCount: { type: DataTypes.INTEGER, defaultValue: 0 },
    lastBuyReset: { type: DataTypes.DATE, defaultValue: DataTypes.NOW }
  });
};