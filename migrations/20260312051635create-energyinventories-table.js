'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('EnergyInventories', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
      orderId: { type: Sequelize.STRING, allowNull: false },
      sellerAddress: { type: Sequelize.STRING, allowNull: false },
      totalEnergy: { type: Sequelize.BIGINT, allowNull: false },
      usedEnergy: { type: Sequelize.BIGINT, allowNull: false },
      availableEnergy: { type: Sequelize.BIGINT, allowNull: false },
      status: { type: Sequelize.ENUM('available','leased','recovering','exhausted'), allowNull: false },
      leasedTo: { type: Sequelize.STRING, allowNull: true },
      leaseExpiresAt: { type: Sequelize.DATE, allowNull: true },
      recoverAt: { type: Sequelize.DATE, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('EnergyInventories');
  }
};