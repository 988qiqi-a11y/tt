const { sequelize, PackageOrder, PackageDailyUsage, User, Balance, BalanceLog } = require('../database');
const { getBasicOrderInfo, increaseQuota } = require('../services/catfeeClient');
const config = require('../config/config');
const logger = require('../utils/logger');
const { Op } = require('sequelize');

const UNIT_PRICE = config.PACKAGE_UNIT_PRICE || 2.3;
const DAILY_FEE = config.PACKAGE_DAILY_FEE || 7;
const AUTO_CLOSE_HOURS = config.PACKAGE_AUTO_CLOSE_HOURS || 4;

let botInstance = null;

/**
 * 设置 bot 实例（由 index.js 调用）
 */
function setBot(bot) {
    botInstance = bot;
}

/**
 * 管理员通知
 */
async function notifyAdmin(message) {
    if (!botInstance) return;
    const adminIds = config.ADMIN_IDS ? config.ADMIN_IDS.split(',').map(id => id.trim()) : [];
    for (const adminId of adminIds) {
        try {
            await botInstance.sendMessage(adminId, `🚨 ${message}`);
        } catch (e) {}
    }
}

/**
 * 用户通知（支持内联键盘）
 */
async function notifyUser(telegramId, message, keyboard = null) {
    if (!botInstance) return;
    const options = keyboard ? { reply_markup: keyboard } : {};
    try {
        await botInstance.sendMessage(telegramId, message, options);
    } catch (err) {
        logger.error(`通知用户 ${telegramId} 失败:`, err.message);
    }
}

/**
 * 退款函数（返回退款金额）
 */
async function refundOrder(order, user, reason = '套餐结束') {
    const refundUnitsCost = order.remainingUnits * UNIT_PRICE;
    const refundDaysCost = order.remainingDays * DAILY_FEE;
    const totalRefund = refundUnitsCost + refundDaysCost;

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
            description: `${reason}：订单 ${order.orderNo}`,
            currency: order.currency
        }, { transaction });
        order.status = 'refunded';
        await order.save({ transaction });
        await transaction.commit();
        return totalRefund;
    } catch (err) {
        await transaction.rollback();
        logger.error(`退款失败: ${err.message}`);
        notifyAdmin(`退款失败: ${order.orderNo}, 用户 ${user.telegramId}`);
        return 0;
    }
}

/**
 * 检查套餐消耗（每30分钟执行）
 */
async function checkPackageConsumption() {
    const activeOrders = await PackageOrder.findAll({
        where: { status: 'active' },
        include: [{ model: User, attributes: ['telegramId'] }]
    });

    for (const order of activeOrders) {
        try {
            // 查询 CatFee 获取最新使用量
            const info = await getBasicOrderInfo(order.targetAddress);
            if (info.code !== 0) {
                logger.error(`获取 ${order.targetAddress} 信息失败: ${info.msg}`);
                continue;
            }

            const currentUsed = info.data?.used_quantity || 0;
            const newUsed = currentUsed - (order.lastUsedQuantity || 0);

            if (newUsed > 0) {
                // 扣除剩余笔数
                order.remainingUnits -= newUsed;
                let extraUnits = 0;
                if (order.remainingUnits < 0) {
                    extraUnits = -order.remainingUnits;
                    order.remainingUnits = 0;
                }

                // 记录每日使用
                const today = new Date().toISOString().slice(0, 10);
                const [usage, created] = await PackageDailyUsage.findOrCreate({
                    where: { orderNo: order.orderNo, date: today },
                    defaults: { usedUnits: 0 }
                });
                usage.usedUnits += newUsed;
                await usage.save();

                // 更新 lastUsedQuantity
                order.lastUsedQuantity = currentUsed;
                await order.save();

                // 处理超额部分
                if (extraUnits > 0) {
                    const extraCost = extraUnits * UNIT_PRICE;
                    const user = await User.findByPk(order.userId);
                    const balanceField = order.currency === 'TRX' ? 'balance' : 'usdtBalance';
                    const balance = await Balance.findOne({ where: { userId: user.id } });
                    const currentBalance = balance ? parseFloat(balance[balanceField]) : 0;

                    if (currentBalance >= extraCost) {
                        // 扣款
                        const transaction = await sequelize.transaction();
                        try {
                            if (order.currency === 'TRX') {
                                await Balance.decrement('balance', { by: extraCost, where: { userId: user.id }, transaction });
                            } else {
                                await Balance.decrement('usdtBalance', { by: extraCost, where: { userId: user.id }, transaction });
                            }
                            await BalanceLog.create({
                                userId: user.id,
                                amount: -extraCost,
                                type: 'package_extra',
                                description: `笔数超额使用 ${extraUnits} 笔`,
                                currency: order.currency
                            }, { transaction });
                            await transaction.commit();
                            await notifyUser(user.telegramId, `⚠️ 您的笔数套餐超额使用了 ${extraUnits} 笔，已从余额扣除 ${extraCost} ${order.currency}。`);
                        } catch (err) {
                            await transaction.rollback();
                            logger.error(`超额扣款失败: ${err.message}`);
                        }
                    } else {
                        // 余额不足，暂停套餐
                        order.status = 'paused';
                        await order.save();
                        await notifyUser(user.telegramId, `❌ 您的笔数套餐超额使用，余额不足，已暂停服务。请充值后联系客服恢复。`);
                        await notifyAdmin(`用户 ${user.telegramId} 套餐 ${order.orderNo} 余额不足，已暂停。`);
                        continue;
                    }
                }

                // 笔数用尽处理
                if (order.remainingUnits === 0 && order.remainingDays > 0) {
                    const autoCloseTime = new Date(Date.now() + AUTO_CLOSE_HOURS * 3600 * 1000);
                    order.expiredAt = autoCloseTime;
                    order.status = 'pending_choice';
                    await order.save();

                    const user = await User.findByPk(order.userId);
                    const keyboard = {
                        inline_keyboard: [
                            [{ text: '➕ 续费笔数', callback_data: `package_renew_units_${order.id}` }],
                            [{ text: '❌ 结束套餐并退款', callback_data: `package_close_${order.id}` }]
                        ]
                    };
                    await notifyUser(user.telegramId,
                        `⚠️ 您的笔数套餐笔数已用完，剩余天数 ${order.remainingDays} 天。请选择：`,
                        keyboard
                    );
                }
            }

            // 检查自动关闭超时（pending_choice 状态）
            if (order.status === 'pending_choice' && order.expiredAt && new Date() > order.expiredAt) {
                const user = await User.findByPk(order.userId);
                const refundAmount = await refundOrder(order, user, '超时未选择自动结束');
                await notifyUser(user.telegramId, `⏰ 您的笔数套餐已超时未选择，已自动结束并退款 ${refundAmount.toFixed(2)} ${order.currency}。`);
            }

        } catch (err) {
            logger.error(`检查套餐消耗出错: ${err.message}`, { orderId: order.id });
        }
    }
}

/**
 * 每日扣除天数费用（每天凌晨执行）
 */
async function deductDailyFee() {
    const activeOrders = await PackageOrder.findAll({
        where: { status: 'active', remainingDays: { [Op.gt]: 0 } },
        include: [{ model: User, attributes: ['telegramId'] }]
    });

    for (const order of activeOrders) {
        try {
            order.remainingDays -= 1;
            await order.save();

            // 天数用尽处理
            if (order.remainingDays === 0 && order.remainingUnits > 0) {
                const autoCloseTime = new Date(Date.now() + AUTO_CLOSE_HOURS * 3600 * 1000);
                order.expiredAt = autoCloseTime;
                order.status = 'pending_choice';
                await order.save();

                const user = await User.findByPk(order.userId);
                const keyboard = {
                    inline_keyboard: [
                        [{ text: '➕ 续费天数', callback_data: `package_renew_days_${order.id}` }],
                        [{ text: '❌ 结束套餐并退款', callback_data: `package_close_${order.id}` }]
                    ]
                };
                await notifyUser(user.telegramId,
                    `⚠️ 您的笔数套餐天数已用完，剩余笔数 ${order.remainingUnits} 笔。请选择：`,
                    keyboard
                );
            }

            // 检查自动关闭超时（pending_choice 状态）
            if (order.status === 'pending_choice' && order.expiredAt && new Date() > order.expiredAt) {
                const user = await User.findByPk(order.userId);
                const refundAmount = await refundOrder(order, user, '超时未选择自动结束');
                await notifyUser(user.telegramId, `⏰ 您的笔数套餐已超时未选择，已自动结束并退款 ${refundAmount.toFixed(2)} ${order.currency}。`);
            }

            // 余额预警
            const user = await User.findByPk(order.userId);
            const balance = await Balance.findOne({ where: { userId: user.id } });
            const currentBalance = balance ? parseFloat(balance[order.currency === 'TRX' ? 'balance' : 'usdtBalance']) : 0;
            const lowBalanceThreshold = order.currency === 'TRX' ? 20 : 5;
            if (currentBalance < lowBalanceThreshold) {
                await notifyUser(user.telegramId,
                    `⚠️ 您的 ${order.currency} 余额不足 ${lowBalanceThreshold}，请及时充值，以免影响套餐使用。`);
            }

            // 剩余笔数/天数预警
            if (order.remainingUnits <= 3 && order.remainingUnits > 0) {
                await notifyUser(user.telegramId,
                    `⚠️ 您的笔数套餐剩余笔数仅剩 ${order.remainingUnits} 笔，请及时续费。`);
            }
            if (order.remainingDays <= 1 && order.remainingDays > 0) {
                await notifyUser(user.telegramId,
                    `⚠️ 您的笔数套餐剩余天数仅剩 ${order.remainingDays} 天，请及时续费。`);
            }

        } catch (err) {
            logger.error(`每日扣费出错: ${err.message}`, { orderId: order.id });
        }
    }
}

/**
 * 启动定时任务（由 index.js 调用）
 */
function startPackageCron(bot) {
    setBot(bot);

    // 每30分钟检查消耗
    setInterval(checkPackageConsumption, 30 * 60 * 1000);

    // 每天凌晨0:05扣除天数
    const now = new Date();
    const nextMidnight = new Date(now);
    nextMidnight.setHours(24, 0, 0, 0);
    const delayToMidnight = nextMidnight - now;
    setTimeout(() => {
        deductDailyFee();
        setInterval(deductDailyFee, 24 * 60 * 60 * 1000);
    }, delayToMidnight);

    logger.info('笔数套餐定时任务已启动');
}

module.exports = {
    startPackageCron
};