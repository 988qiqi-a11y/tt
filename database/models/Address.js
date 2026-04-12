module.exports = (sequelize, DataTypes) => {
  return sequelize.define('Address', {
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'Users', key: 'id' }
    },
    address: {
      type: DataTypes.STRING(64),
      allowNull: false,
      validate: {
        is: /^T[a-zA-Z0-9]{33}$/
      }
    },
    isDefault: {
      type: DataTypes.BOOLEAN,
      defaultValue: false
    }
  });
};