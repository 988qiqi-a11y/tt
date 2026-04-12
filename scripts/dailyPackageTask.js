const { sequelize, PackageOrder, PackageDailyUsage, User, Balance } = require('../database');
const { getBasicOrderInfo } = require('../services/catfeeClient');
const { getRemainingDays, DAILY_FEE, UNIT_PRICE } = require('../services/packageService');
const config = require('../config/config');
const logger = require('../utils/logger');

let botInstance = null;

function setBot(bot) {
    botInstance = bot;
}

async function notifyUser(telegramId, message) {
    if (!botInstance) return;
    try {
        await botInstance.sendMessage(telegramId, message);
    } catch (err) {
        logger.error(`通知用户 ${telegramId} 失败:`, err.message);
    }
}

async function dailyTask() {
    logger.info('开始执行每日套餐任务...');

    const orders = await PackageOrder.findAll({
        where: { status: 'active' },
        include: [{ model: User, attributes: ['telegramId'] }]
    });

    for (const order of orders) {
        try {
            // 1. 记录昨日消耗
            const info = await getBasicOrderInfo(order.targetAddress);
            if (info.code !== 0) continue;

            const currentUsed = info.data?.used_quantity || 0;
            const lastUsed = order.lastUsedQuantity || 0;
            const newUsed = currentUsed - lastUsed;

            if (newUsed > 0) {
                const yesterday = new Date();
                yesterday.setDate(yesterday.getDate() - 1);
                const dateStr = yesterday.toISOString().slice(0, 10);
                const [record] = await PackageDailyUsage.findOrCreate({
                    where: { orderNo: order.orderNo, date: dateStr },
                    defaults: { usedUnits: 0 }
                });
                record.usedUnits += newUsed;
                await record.save();

                order.lastUsedQuantity = currentUsed;
                await order.save();
            }

            // 2. 发送预警
            const remainingDays = getRemainingDays(order);
            const remainingUnits = (order.totalUnits || 0) - (order.lastUsedQuantity || 0);
            const user = order.User;
            if (!user) continue;

            if (remainingDays <= config.PACKAGE_ALERT_DAYS && remainingDays > 0) {
                await notifyUser(user.telegramId, `⚠️ 您的笔数套餐剩余天数仅剩 ${remainingDays} 天，请及时续费。`);
            }
            if (remainingUnits <= config.PACKAGE_ALERT_UNITS && remainingUnits > 0) {
                await notifyUser(user.telegramId, `⚠️ 您的笔数套餐剩余笔数仅剩 ${remainingUnits} 笔，请及时续费。`);
            }

        } catch (err) {
            logger.error(`处理套餐 ${order.id} 失败:`, err.message);
        }
    }

    logger.info('每日套餐任务完成');
}

module.exports = { setBot, dailyTask };