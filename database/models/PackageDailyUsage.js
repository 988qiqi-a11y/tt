module.exports = (sequelize, DataTypes) => {
  const PackageDailyUsage = sequelize.define('PackageDailyUsage', {
    orderId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: 'PackageOrders',
        key: 'id'
      },
      comment: '套餐订单ID'
    },
    date: {
      type: DataTypes.DATEONLY,
      allowNull: false,
      comment: '日期（YYYY-MM-DD）'
    },
    usedUnits: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      comment: '当日消耗笔数'
    }
  }, {
    tableName: 'PackageDailyUsages',
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['orderId', 'date']
      }
    ]
  });

  // 关联（可选）
  PackageDailyUsage.associate = (models) => {
    PackageDailyUsage.belongsTo(models.PackageOrder, { foreignKey: 'orderId' });
  };

  return PackageDailyUsage;
};