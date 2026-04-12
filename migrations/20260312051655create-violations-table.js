'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('Violations', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
      sellerAddress: { type: Sequelize.STRING, allowNull: false },
      orderId: { type: Sequelize.STRING, allowNull: false },
      violationType: { type: Sequelize.ENUM('early_undelegate'), allowNull: false },
      txHash: { type: Sequelize.STRING, allowNull: true },
      detectedAt: { type: Sequelize.DATE, allowNull: false },
      status: { type: Sequelize.ENUM('pending','confirmed','resolved'), allowNull: false, defaultValue: 'pending' },
      note: { type: Sequelize.TEXT, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('Violations');
  }
};