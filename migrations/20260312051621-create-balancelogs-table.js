'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('BalanceLogs', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
      userId: { type: Sequelize.INTEGER, allowNull: false },
      amount: { type: Sequelize.DECIMAL(20,6), allowNull: false },
      type: { type: Sequelize.ENUM('recharge','purchase','refund','subscription','refill'), allowNull: false },
      relatedId: { type: Sequelize.STRING, allowNull: true },
      description: { type: Sequelize.STRING, allowNull: true },
      currency: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'TRX' },
      createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('BalanceLogs');
  }
};