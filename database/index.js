const { Sequelize } = require('sequelize');
const config = require('../config/config');

const sequelize = new Sequelize(
  config.DB_NAME,
  config.DB_USER,
  config.DB_PASSWORD,
  {
    host: config.DB_HOST,
    port: config.DB_PORT,
    dialect: 'mysql',
    logging: false,
  }
);

// 原有模型
const User = require('./models/User')(sequelize, Sequelize);
const Order = require('./models/Order')(sequelize, Sequelize);
const EnergyInventory = require('./models/EnergyInventory')(sequelize, Sequelize);
const Transaction = require('./models/Transaction')(sequelize, Sequelize);
const Violation = require('./models/Violation')(sequelize, Sequelize);
const Balance = require('./models/Balance')(sequelize, Sequelize);
const BalanceLog = require('./models/BalanceLog')(sequelize, Sequelize);
const RechargeOrder = require('./models/RechargeOrder')(sequelize, Sequelize);
const Address = require('./models/Address')(sequelize, Sequelize);

// 新增服务相关模型
const ServiceOrder = require('./models/ServiceOrder')(sequelize, Sequelize);
const ServiceRecord = require('./models/ServiceRecord')(sequelize, Sequelize);
const PackageOrder = require('./models/PackageOrder')(sequelize, Sequelize);
const PackageDailyUsage = require('./models/PackageDailyUsage')(sequelize, Sequelize);

// 原有关联（保持不变）
User.hasMany(Order, { as: 'sellerOrders', foreignKey: 'sellerId' });
User.hasMany(Order, { as: 'buyerOrders', foreignKey: 'buyerId' });
Order.belongsTo(User, { as: 'seller', foreignKey: 'sellerId' });
Order.belongsTo(User, { as: 'buyer', foreignKey: 'buyerId' });

User.hasOne(Balance, { foreignKey: 'userId' });
Balance.belongsTo(User, { foreignKey: 'userId' });

User.hasMany(BalanceLog, { foreignKey: 'userId' });
BalanceLog.belongsTo(User, { foreignKey: 'userId' });

User.hasMany(RechargeOrder, { foreignKey: 'userId' });
RechargeOrder.belongsTo(User, { foreignKey: 'userId' });

User.hasMany(Address, { foreignKey: 'userId' });
Address.belongsTo(User, { foreignKey: 'userId' });

// 新增关联（可选，便于查询）
User.hasMany(ServiceOrder, { foreignKey: 'userId' });
ServiceOrder.belongsTo(User, { foreignKey: 'userId' });

ServiceOrder.hasMany(ServiceRecord, { foreignKey: 'orderNo', sourceKey: 'orderNo' });
ServiceRecord.belongsTo(ServiceOrder, { foreignKey: 'orderNo', targetKey: 'orderNo' });

// 新增 PackageOrder 关联
User.hasMany(PackageOrder, { foreignKey: 'userId' });
PackageOrder.belongsTo(User, { foreignKey: 'userId' });
Address.hasMany(PackageOrder, { foreignKey: 'addressId' });
PackageOrder.belongsTo(Address, { foreignKey: 'addressId' });

// ========== 修改：PackageDailyUsage 与 PackageOrder 的关联使用 orderId ==========
PackageDailyUsage.belongsTo(PackageOrder, { foreignKey: 'orderId' });
PackageOrder.hasMany(PackageDailyUsage, { foreignKey: 'orderId' });

module.exports = {
  sequelize,
  User,
  Order,
  EnergyInventory,
  Transaction,
  Violation,
  Balance,
  BalanceLog,
  RechargeOrder,
  Address,
  ServiceOrder,
  ServiceRecord,
  PackageOrder,
  PackageDailyUsage,
};