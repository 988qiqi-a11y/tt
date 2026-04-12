'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('Orders', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
      orderId: { type: Sequelize.STRING, unique: true, allowNull: false },
      sellerId: { type: Sequelize.INTEGER, allowNull: true },
      buyerId: { type: Sequelize.INTEGER, allowNull: true },
      pricePerUnit: { type: Sequelize.DECIMAL(10,2), allowNull: false },
      totalUnits: { type: Sequelize.INTEGER, allowNull: false },
      remainingUnits: { type: Sequelize.INTEGER, allowNull: false },
      status: { type: Sequelize.ENUM('pending_seller_delegate','active','partially_matched','completed','cancelled','violation'), allowNull: false },
      sellerDelegated: { type: Sequelize.BOOLEAN, allowNull: true },
      sellerDelegateTx: { type: Sequelize.STRING, allowNull: true },
      sellerDelegateAmount: { type: Sequelize.BIGINT, allowNull: true },
      lockExpiresAt: { type: Sequelize.DATE, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('Orders');
  }
};