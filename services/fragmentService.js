const logger = require('../utils/logger');

// ==================== 套餐常量 ====================
const DAILY_FEE = 3;      // 每日订阅费（TRX）
const UNIT_PRICE = 2.3;   // 单笔能量价格（TRX）

/**
 * 计算套餐总费用
 * @param {number} days 天数
 * @param {number} units 笔数
 * @returns {object} { daysCost, unitsCost, total }
 */
function calculateCost(days, units) {
    const daysCost = days * DAILY_FEE;
    const unitsCost = units * UNIT_PRICE;
    return {
        daysCost,
        unitsCost,
        total: daysCost + unitsCost
    };
}

/**
 * 获取剩余天数（基于创建时间和套餐总天数实时计算）
 * @param {Object} order PackageOrder 实例
 * @returns {number} 剩余天数（不小于0）
 */
function getRemainingDays(order) {
    const createdAt = new Date(order.createdAt);
    const now = new Date();
    // 获取创建日期和当前日期的0点时间戳
    const createDay = new Date(createdAt.getFullYear(), createdAt.getMonth(), createdAt.getDate());
    const currentDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    // 计算已使用天数（购买当天算1天）
    const daysUsed = Math.floor((currentDay - createDay) / (24 * 60 * 60 * 1000)) + 1;
    const remaining = order.totalDays - daysUsed;
    return Math.max(0, remaining);
}

/**
 * 获取剩余笔数（基于 CatFee 实时查询，需要传入 order 和已获取的 CatFee 数据）
 * 实际使用时需调用 getBasicOrderInfo 获取 used_quantity
 * @param {Object} order PackageOrder 实例
 * @param {number} usedQuantity 已使用笔数（从 CatFee 获取）
 * @returns {number} 剩余笔数
 */
async function getRemainingUnits(order, usedQuantity = null) {
    if (usedQuantity === null) {
        // 如果没有提供 usedQuantity，则需要从外部传入或重新获取
        // 这里为保持接口简单，假设外部调用时已获取
        return order.totalUnits - (order.lastUsedQuantity || 0);
    }
    const remaining = order.totalUnits - usedQuantity;
    return Math.max(0, remaining);
}

module.exports = {
    DAILY_FEE,
    UNIT_PRICE,
    calculateCost,
    getRemainingDays,
    getRemainingUnits
};