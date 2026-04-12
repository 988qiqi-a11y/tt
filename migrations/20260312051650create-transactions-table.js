'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('Transactions', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
      txHash: { type: Sequelize.STRING, unique: true, allowNull: false },
      type: { type: Sequelize.ENUM('payment','delegate','undelegate','settlement'), allowNull: false },
      fromAddress: { type: Sequelize.STRING, allowNull: false },
      toAddress: { type: Sequelize.STRING, allowNull: false },
      amount: { type: Sequelize.DECIMAL(20,6), allowNull: true },
      energyAmount: { type: Sequelize.BIGINT, allowNull: true },
      orderId: { type: Sequelize.STRING, allowNull: true },
      status: { type: Sequelize.ENUM('pending','confirmed','failed'), allowNull: false, defaultValue: 'pending' },
      memo: { type: Sequelize.STRING, allowNull: true },
      blockNumber: { type: Sequelize.INTEGER, allowNull: true },
      timestamp: { type: Sequelize.DATE, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('Transactions');
  }
};