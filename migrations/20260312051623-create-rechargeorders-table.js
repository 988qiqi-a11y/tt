'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('RechargeOrders', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
      userId: { type: Sequelize.INTEGER, allowNull: false },
      orderNo: { type: Sequelize.STRING(32), unique: true, allowNull: false },
      baseAmount: { type: Sequelize.DECIMAL(20,6), allowNull: false },
      tailAmount: { type: Sequelize.DECIMAL(10,6), allowNull: false },
      totalAmount: { type: Sequelize.DECIMAL(20,6), allowNull: false },
      currency: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'TRX' },
      status: { type: Sequelize.ENUM('pending','completed','expired'), allowNull: false, defaultValue: 'pending' },
      expiresAt: { type: Sequelize.DATE, allowNull: false },
      txHash: { type: Sequelize.STRING(64), allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('RechargeOrders');
  }
};