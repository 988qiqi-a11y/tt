const { User, Balance, BalanceLog, PackageOrder, Address } = require('../database');
const { createBasicOrder, getBasicOrderInfo, increaseQuota, disableBasicOrder } = require('./catfeeClient');
const config = require('../config/config');
const logger = require('../utils/logger');
const { Op } = require('sequelize');

const DAILY_FEE = config.PACKAGE_DAILY_FEE;
const UNIT_PRICE = config.PACKAGE_UNIT_PRICE;

/**
 * 从 CatFee 获取套餐实际剩余笔数
 * @param {Object} order - PackageOrder 实例
 * @returns {Promise<number>} 剩余笔数
 */
async function getRemainingUnits(order) {
    try {
        const info = await getBasicOrderInfo(order.targetAddress);
        if (info.code !== 0) {
            logger.error(`获取 ${order.targetAddress} CatFee 信息失败: ${info.msg}`);
            return order.totalUnits; // 失败时返回总笔数（保守）
        }
        const usedQuantity = info.data?.used_quantity || 0;
        return Math.max(0, order.totalUnits - usedQuantity);
    } catch (err) {
        logger.error(`获取剩余笔数失败: ${err.message}`);
        return order.totalUnits;
    }
}

/**
 * 计算剩余天数
 * @param {Object} order - PackageOrder 实例
 * @returns {number} 剩余天数
 */
function getRemainingDays(order) {
    const createdAt = new Date(order.createdAt);
    const now = new Date();
    const daysPassed = Math.floor((now - createdAt) / (24 * 3600 * 1000));
    return Math.max(0, order.totalDays - daysPassed);
}

/**
 * 退款剩余费用
 * @param {Object} order - PackageOrder 实例
 * @param {Object} user - User 实例
 * @param {Object} bot - Telegram bot 实例（可选，用于发送通知）
 * @returns {Promise<number>} 退款金额
 */
async function refundOrder(order, user, bot = null) {
    const remainingUnits = await getRemainingUnits(order);
    const remainingDays = getRemainingDays(order);
    const refundUnits = remainingUnits * UNIT_PRICE;
    const refundDays = remainingDays * DAILY_FEE;
    const totalRefund = refundUnits + refundDays;

    if (totalRefund <= 0) return 0;

    const transaction = await sequelize.transaction();
    try {
        if (order.currency === 'TRX') {
            await Balance.increment('balance', { by: totalRefund, where: { userId: user.id }, transaction });
        } else {
            await Balance.increment('usdtBalance', { by: totalRefund, where: { userId: user.id }, transaction });
        }
        await BalanceLog.create({
            userId: user.id,
            amount: totalRefund,
            type: 'refund',
            description: `笔数套餐退款：${order.orderNo}`,
            currency: order.currency
        }, { transaction });
        order.status = 'refunded';
        await order.save({ transaction });
        await transaction.commit();

        if (bot) {
            await bot.sendMessage(user.telegramId, `💰 套餐已关闭，退款 ${totalRefund.toFixed(2)} ${order.currency} 已到账。`);
        }
        return totalRefund;
    } catch (err) {
        await transaction.rollback();
        logger.error(`退款失败: ${err.message}`);
        if (bot) {
            await bot.sendMessage(user.telegramId, '❌ 退款失败，请联系客服。');
        }
        return 0;
    }
}

/**
 * 关闭套餐（调用 CatFee 禁用，并退款）
 */
async function closePackage(order, user, bot) {
    try {
        await disableBasicOrder(order.targetAddress);
    } catch (err) {
        logger.error(`关闭 CatFee 套餐失败: ${err.message}`);
        // 继续退款，不影响退款流程
    }
    return refundOrder(order, user, bot);
}

/**
 * 计算购买费用
 */
function calculateCost(days, units) {
    return {
        daysCost: days * DAILY_FEE,
        unitsCost: units * UNIT_PRICE,
        total: days * DAILY_FEE + units * UNIT_PRICE
    };
}

module.exports = {
    getRemainingUnits,
    getRemainingDays,
    refundOrder,
    closePackage,
    calculateCost,
    DAILY_FEE,
    UNIT_PRICE
};