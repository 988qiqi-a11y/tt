const { User, Balance, BalanceLog, Address, PackageOrder, PackageDailyUsage } = require('../../database');
const { createBasicOrder, increaseQuota, disableBasicOrder } = require('../../services/catfeeClient');
const { getRemainingUnits, getRemainingDays, calculateCost, DAILY_FEE, UNIT_PRICE } = require('../../services/packageService');
const exchangeRate = require('../../utils/exchangeRate');
const { generateOrderNo } = require('../../utils/helpers');
const logger = require('../../utils/logger');
const sequelize = require('../../database').sequelize;
const { Op } = require('sequelize');
const path = require('path');
const fs = require('fs');

// 管理员ID列表
const adminIds = process.env.ADMIN_IDS ? process.env.ADMIN_IDS.split(',').map(id => id.trim()) : [];

// ========== 视频 file_id 缓存（内存） ==========
const videoFileIdCache = new Map(); // key: 视频文件名，value: file_id

// 临时存储用户输入状态
const userTemp = new Map();

let botInstance = null;

// ========== 全局标记：正在等待输入购买参数的聊天ID ==========
global.pendingPackageInputs = global.pendingPackageInputs || new Map();

// ==================== 辅助函数 ====================
async function sendUserMessage(bot, chatId, text, keyboard = null) {
    const options = { parse_mode: 'Markdown' };
    if (keyboard) options.reply_markup = keyboard;
    await bot.sendMessage(chatId, text, options);
}

async function notifyAdmin(message) {
    for (const id of adminIds) {
        try {
            await botInstance.sendMessage(id, `🚨 ${message}`);
        } catch (e) {}
    }
}

/**
 * 退款函数（实时计算剩余天数和笔数）
 */
async function refundOrder(order, user, bot) {
    // 直接计算已使用天数
    const createdAt = new Date(order.createdAt);
    const now = new Date();
    const startDate = new Date(createdAt.getFullYear(), createdAt.getMonth(), createdAt.getDate());
    const endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const daysPassed = Math.floor((endDate - startDate) / (24 * 60 * 60 * 1000));
    const usedDays = daysPassed + 1; // 购买当天算1天
    const remainingDays = Math.max(0, order.totalDays - usedDays);
    
    // 获取剩余笔数（从 CatFee 实时查询）
    let remainingUnits;
    try {
        remainingUnits = await getRemainingUnits(order);
    } catch (err) {
        logger.error(`获取剩余笔数失败: ${err.message}，使用订单记录值`);
        remainingUnits = order.remainingUnits;
    }
    // 确保剩余笔数不为负数
    remainingUnits = Math.max(0, remainingUnits);
    
    const refundUnitsCost = remainingUnits * order.unitPrice;
    const refundDaysCost = remainingDays * order.dailyFee;
    const totalRefund = refundUnitsCost + refundDaysCost;
    
    console.log(`[退款调试] 订单 ${order.orderNo}:
      创建时间: ${order.createdAt}
      当前时间: ${now}
      总天数: ${order.totalDays}
      已使用天数: ${usedDays}
      剩余天数: ${remainingDays}
      剩余笔数: ${remainingUnits}
      退款金额: 笔数 ${refundUnitsCost}, 天数 ${refundDaysCost}, 合计 ${totalRefund}
    `);
    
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
            description: `套餐退款：${order.orderNo}`,
            currency: order.currency
        }, { transaction });
        order.status = 'refunded';
        await order.save({ transaction });
        await transaction.commit();
        
        // 如果提供了 bot 实例，通知用户退款到账
        if (bot) {
            await bot.sendMessage(user.telegramId, `💰 套餐已关闭，退款 ${totalRefund.toFixed(2)} ${order.currency} 已到账。`);
        }
        return totalRefund;
    } catch (err) {
        if (transaction && !transaction.finished) await transaction.rollback();
        logger.error('退款失败:', err);
        if (bot) {
            await bot.sendMessage(user.telegramId, '❌ 退款失败，请联系客服。');
        }
        return 0;
    }
}

// ==================== 宣传页 ====================
async function showPromo(bot, chatId) {
    // 宣传文本（已润色）
    const text = 
        `⚡️ **笔数套餐** ⚡️ @Fujianbot · 福见您的全能助手\n\n` +
        `✨ **优势**\n` +
        `▫️ 24小时全天候为您的地址维持 **131,000** 能量（足够两笔普通交易，且无 U 可单笔）\n` +
        `▫️ 预存笔数 **没用完可随时退款**\n\n` +
        `💰 **费用**\n` +
        `• 每日订阅费：**3 TRX**\n` +
        `• 单笔能量（65,000）：**2.3 TRX**\n\n` +
        `📌 **示例**\n` +
        `购买 **30天 / 100笔** 套餐，预付：\n` +
        `\`30 × 3 + 100 × 2.3 = 320 TRX\`\n\n` +
        `📞 **联系客服**\n` +
        `如有疑问，请联系 @QQQQQQ2`;

    // 按钮布局：第一行购买套餐，第二行我的套餐和关闭并排
    const keyboard = {
        inline_keyboard: [
            [{ text: '📦 购买套餐', callback_data: 'package_buy' }],
            [
                { text: '📋 我的套餐', callback_data: 'package_my' },
                { text: '❌ 关闭', callback_data: 'package_close_promo' }
            ]
        ]
    };

    const videoPath = path.join(__dirname, '../graph/sp1.mp4');
    const fileName = path.basename(videoPath);

    // 尝试发送带 caption 的视频
    const trySendVideoWithCaption = async () => {
        // 优先使用缓存的 file_id
        let fileId = videoFileIdCache.get(fileName);
        if (fileId) {
            try {
                await bot.sendVideo(chatId, fileId, {
                    caption: text,
                    parse_mode: 'Markdown',
                    reply_markup: keyboard
                });
                return true;
            } catch (err) {
                logger.error(`使用缓存 file_id 发送视频失败: ${err.message}`);
                videoFileIdCache.delete(fileName);
            }
        }

        // 缓存失效或不存在，尝试发送本地文件
        if (fs.existsSync(videoPath)) {
            try {
                const sent = await bot.sendVideo(chatId, videoPath, {
                    caption: text,
                    parse_mode: 'Markdown',
                    reply_markup: keyboard
                });
                if (sent.video && sent.video.file_id) {
                    videoFileIdCache.set(fileName, sent.video.file_id);
                    logger.info(`已缓存视频 file_id: ${fileName}`);
                }
                return true;
            } catch (err) {
                logger.error(`发送本地视频失败: ${err.message}`);
            }
        } else {
            logger.warn(`视频文件不存在: ${videoPath}`);
        }
        return false;
    };

    const videoSent = await trySendVideoWithCaption();
    if (!videoSent) {
        // 视频发送失败，降级为纯文本消息
        logger.info('视频发送失败，发送纯文本宣传页');
        await sendUserMessage(bot, chatId, text, keyboard);
    }
}

// ==================== 购买流程 ====================
async function startPurchase(bot, chatId) {
    console.log(`[DEBUG] startPurchase 开始，chatId: ${chatId}`);
    global.pendingPackageInputs.set(chatId, true);
    userTemp.set(chatId, { step: 'await_days' });
    await bot.sendMessage(chatId,
        `📦 **购买笔数套餐**\n\n` +
        `请输入套餐天数（正整数）：\n` +
        `（每天收取 ${DAILY_FEE} TRX 订阅费）`,
        { parse_mode: 'Markdown', reply_markup: { force_reply: true } }
    );
}

async function handleDaysInput(bot, chatId, user, daysValue) {
    const days = daysValue; // 已经是数字
    console.log(`[DEBUG] handleDaysInput 收到天数: ${days}, 当前状态:`, userTemp.get(chatId));
    if (isNaN(days) || days <= 0) {
        console.log(`[DEBUG] 天数无效，重新提示`);
        await bot.sendMessage(chatId, '天数必须是正整数，请重新输入：', { reply_markup: { force_reply: true } });
        return;
    }

    const temp = userTemp.get(chatId) || {};
    temp.days = days;
    temp.step = 'await_units';
    userTemp.set(chatId, temp);
    console.log(`[DEBUG] 更新状态:`, userTemp.get(chatId));

    await bot.sendMessage(chatId,
        `✅ 天数：${days} 天\n\n` +
        `请输入总笔数（正整数）：\n` +
        `（每笔 ${UNIT_PRICE} TRX，使用越多越划算）`,
        { parse_mode: 'Markdown', reply_markup: { force_reply: true } }
    );
}

// 修改后的 handleUnitsInput：只显示地址选择（不带费用预览）
async function handleUnitsInput(bot, chatId, user, unitsValue) {
    const units = unitsValue; // 已经是数字
    console.log(`[DEBUG] handleUnitsInput 收到笔数: ${units}, 当前状态:`, userTemp.get(chatId));
    if (isNaN(units) || units <= 0) {
        console.log(`[DEBUG] 笔数无效，重新提示`);
        await bot.sendMessage(chatId, '笔数必须是正整数，请重新输入：', { reply_markup: { force_reply: true } });
        return;
    }

    const temp = userTemp.get(chatId);
    if (!temp || !temp.days) {
        console.log(`[DEBUG] 状态异常，重新开始购买`);
        await startPurchase(bot, chatId);
        return;
    }

    const days = temp.days;
    const cost = calculateCost(days, units);
    console.log(`[DEBUG] 计算费用: 天数=${days}, 笔数=${units}, 总费用=${cost.total} TRX`);

    // 存储费用信息到 userTemp
    temp.units = units;
    temp.cost = cost;
    userTemp.set(chatId, temp);

    // 显示地址选择（不带费用）
    const addresses = await Address.findAll({ where: { userId: user.id } });
    let keyboard;
    if (addresses.length > 0) {
        keyboard = {
            inline_keyboard: addresses.map(addr => ([{
                text: addr.address.slice(0, 8) + '...' + addr.address.slice(-4),
                callback_data: `package_select_addr_${days}_${units}_${addr.id}`
            }]))
        };
        keyboard.inline_keyboard.push([{ text: '➕ 添加新地址', callback_data: `package_add_addr_${days}_${units}` }]);
    } else {
        keyboard = {
            inline_keyboard: [[{ text: '➕ 添加地址', callback_data: `package_add_addr_${days}_${units}` }]]
        };
    }

    await sendUserMessage(bot, chatId, '📌 请选择接收能量的地址：', keyboard);
    global.pendingPackageInputs?.delete(chatId);
}

// 地址选择后，显示套餐预览 + 余额支付 + 充值
async function handleAddressSelected(bot, chatId, days, units, addressId) {
    const temp = userTemp.get(chatId);
    if (!temp || temp.days !== days || temp.units !== units) {
        await startPurchase(bot, chatId);
        return;
    }

    const address = await Address.findByPk(addressId);
    if (!address) {
        return bot.sendMessage(chatId, '地址不存在，请重新选择。');
    }

    const cost = temp.cost;

    // 保存选中的地址到临时状态
    temp.selectedAddressId = addressId;
    userTemp.set(chatId, temp);

    const previewText = 
        `📊 **套餐预览**\n\n` +
        `📍 地址：\`${address.address}\`\n` +
        `📅 天数：${days} 天 × ${DAILY_FEE} = ${cost.daysCost} TRX\n` +
        `✨ 笔数：${units} 笔 × ${UNIT_PRICE} = ${cost.unitsCost} TRX\n` +
        `💰 **总计：${cost.total} TRX**\n\n` +
        `请选择支付方式：`;

    const keyboard = {
        inline_keyboard: [
            [{ text: '💎 余额支付', callback_data: `package_pay_balance_${days}_${units}` }],
            [{ text: '💵 充值', callback_data: 'profile_deposit' }],
            [{ text: '◀️ 返回', callback_data: 'package_back_to_units' }]
        ]
    };
    await sendUserMessage(bot, chatId, previewText, keyboard);
}

// 余额支付（复用原有扣款逻辑，使用已保存的地址）
async function handlePayBalance(bot, chatId, user, days, units) {
    const temp = userTemp.get(chatId);
    if (!temp || temp.days !== days || temp.units !== units || !temp.selectedAddressId) {
        await startPurchase(bot, chatId);
        return;
    }

    const cost = temp.cost;
    const address = await Address.findByPk(temp.selectedAddressId);
    if (!address) {
        return bot.sendMessage(chatId, '地址已失效，请重新选择。');
    }

    // 余额检查与扣款
    const balance = await Balance.findOne({ where: { userId: user.id } });
    let payCurrency = null;
    let payAmount = null;

    const trxBalance = balance ? parseFloat(balance.balance) : 0;
    if (trxBalance >= cost.total) {
        payCurrency = 'TRX';
        payAmount = cost.total;
        console.log(`[DEBUG] 使用 TRX 支付: ${payAmount} TRX`);
    } else {
        try {
            const rate = await exchangeRate.getTrxUsdtRate();
            const usdtNeeded = cost.total / rate;
            const usdtBalance = balance ? parseFloat(balance.usdtBalance) : 0;
            if (usdtBalance >= usdtNeeded) {
                payCurrency = 'USDT';
                payAmount = usdtNeeded;
                cost.totalUsdt = usdtNeeded;
                console.log(`[DEBUG] 使用 USDT 支付: ${payAmount} USDT (汇率 ${rate})`);
            } else {
                await sendUserMessage(bot, chatId,
                    `❌ 余额不足，需要 ${cost.total} TRX 或约 ${usdtNeeded.toFixed(2)} USDT。\n` +
                    `当前余额：${trxBalance} TRX，${usdtBalance} USDT。`
                );
                return;
            }
        } catch (err) {
            logger.error('汇率获取失败:', err);
            await sendUserMessage(bot, chatId, '❌ 获取汇率失败，请稍后重试。');
            return;
        }
    }

    const transaction = await sequelize.transaction();
    try {
        // 扣款
        if (payCurrency === 'TRX') {
            await Balance.decrement('balance', { by: payAmount, where: { userId: user.id }, transaction });
        } else {
            await Balance.decrement('usdtBalance', { by: payAmount, where: { userId: user.id }, transaction });
        }

        await BalanceLog.create({
            userId: user.id,
            amount: -cost.total,
            type: 'package_purchase',
            description: `购买笔数套餐：${days}天 / ${units}笔`,
            currency: payCurrency
        }, { transaction });

        // 创建订单，直接绑定地址
        const orderNo = generateOrderNo('PKG-');
        const order = await PackageOrder.create({
            orderNo,
            userId: user.id,
            addressId: address.id,
            targetAddress: address.address,
            totalDays: days,
            totalUnits: units,
            unitPrice: UNIT_PRICE,
            dailyFee: DAILY_FEE,
            totalAmount: cost.total,
            currency: payCurrency,
            remainingUnits: units,
            remainingDays: days,
            status: 'active'
        }, { transaction });

        await transaction.commit();
        userTemp.delete(chatId);
        console.log(`[DEBUG] 订单创建成功，orderId: ${order.id}`);

        // 调用 CatFee 开通（增强错误处理）
        try {
            const totalEnergy = units * require('../../config/config').ENERGY_PER_UNIT;
            // 计算过期时间：当前时间 + 天数 × 24小时
            const expireTimestamp = Date.now() + days * 24 * 60 * 60 * 1000;
            const result = await createBasicOrder(address.address, totalEnergy, expireTimestamp);
            if (result.code !== 0) {
                const errorMsg = result.msg || '';
                // 根据错误信息分类处理
                if (errorMsg.includes('already exist') || errorMsg.includes('exists') || errorMsg.includes('exist')) {
                    // 地址已有套餐
                    await sendUserMessage(bot, chatId,
                        `⚠️ 该地址已在 CatFee 平台开通套餐。\n\n` +
                        `如需续费或查看详情，请进入【我的套餐】。`,
                        {
                            inline_keyboard: [
                                [{ text: '📋 查看我的套餐', callback_data: 'package_my' }],
                                [{ text: '◀️ 返回', callback_data: 'package_back_to_promo' }]
                            ]
                        }
                    );
                    await refundOrder(order, user, bot);
                    return;
                } else if (errorMsg.includes('not been activated') || errorMsg.includes('not activated')) {
                    // 地址未激活
                    await sendUserMessage(bot, chatId,
                        `❌ 地址 **${address.address}** 尚未在 TRON 网络激活。\n\n` +
                        `请确保该地址至少有过一笔交易（如接收少量 TRX 激活）。\n` +
                        `您可以选择其他地址，或激活后重新购买。`,
                        {
                            inline_keyboard: [
                                [{ text: '🔄 更换地址', callback_data: `package_select_addr_${days}_${units}` }],
                                [{ text: '❌ 取消', callback_data: 'package_back_to_promo' }]
                            ]
                        }
                    );
                    await refundOrder(order, user, bot);
                    return;
                } else {
                    // 其他未知错误
                    throw new Error(errorMsg || 'CatFee 开通失败');
                }
            }
            order.catfeeQuotaId = result.data?.id || null;
            await order.save();
        } catch (err) {
            logger.error('CatFee 开通失败:', err);
            await sendUserMessage(bot, chatId, `❌ 套餐开通失败：${err.message}\n已退款，请联系客服。`);
            await refundOrder(order, user, bot);
            return;
        }

        await sendUserMessage(bot, chatId,
            `✅ 笔数套餐已激活！\n` +
            `📅 剩余天数：${getRemainingDays(order)} 天\n` +
            `✨ 剩余笔数：${await getRemainingUnits(order)} 笔\n` +
            `📍 地址：\`${address.address}\`\n\n` +
            `系统会自动维持能量，用完即止。`
        );

    } catch (err) {
        if (transaction) await transaction.rollback();
        logger.error('支付失败:', err);
        await sendUserMessage(bot, chatId, '❌ 支付失败，请稍后重试。');
        notifyAdmin(`用户 ${user.telegramId} 购买套餐支付失败: ${err.message}`);
    }
}

// 返回上一步（从预览页返回到输入笔数）
async function handleBackToUnits(bot, chatId) {
    console.log(`[DEBUG] handleBackToUnits 被调用，当前状态:`, userTemp.get(chatId));
    const state = userTemp.get(chatId);
    if (state && state.days) {
        // 回退到 await_units 步骤，保留天数
        state.step = 'await_units';
        userTemp.set(chatId, state);
        console.log(`[DEBUG] 回退到 await_units，状态:`, state);
        await bot.sendMessage(chatId,
            `✅ 天数：${state.days} 天\n\n` +
            `请重新输入总笔数（正整数）：\n` +
            `（每笔 ${UNIT_PRICE} TRX，使用越多越划算）`,
            { parse_mode: 'Markdown', reply_markup: { force_reply: true } }
        );
    } else {
        console.log(`[DEBUG] 状态异常，回到购买起点`);
        await startPurchase(bot, chatId);
    }
}

// 注意：以下 handleSelectAddress 保留以兼容旧回调，但新流程中不再使用
async function handleSelectAddress(bot, chatId, days, units, addressId) {
    console.log(`[DEBUG] handleSelectAddress 被调用（兼容旧流程），将重定向到 handleAddressSelected`);
    await handleAddressSelected(bot, chatId, days, units, addressId);
}

// 以下函数保持不变（原有 handlePay 仍保留，但实际不再被使用；可根据需要注释或删除，但为兼容暂保留）
async function handlePay(bot, chatId, user, days, units) {
    console.log(`[DEBUG] handlePay 被调用（已废弃），将重定向到 startPurchase`);
    await startPurchase(bot, chatId);
}

// ==================== 我的套餐 ====================
async function showMyPackages(bot, chatId, user) {
    const orders = await PackageOrder.findAll({
        where: { userId: user.id, status: 'active' },
        include: [{ model: Address, as: 'Address' }]
    });

    if (orders.length === 0) {
        await sendUserMessage(bot, chatId, '您还没有任何套餐，请先购买。');
        return;
    }

    let message = `📦 **您的笔数套餐列表**\n\n`;
    const keyboard = [];

    for (const order of orders) {
        const address = order.Address;
        // 地址截取前6位 + ... + 后4位
        const shortAddr = address 
            ? address.address.slice(0, 6) + '...' + address.address.slice(-4) 
            : order.targetAddress.slice(0, 6) + '...';
        const remainingDays = getRemainingDays(order);
        const remainingUnits = await getRemainingUnits(order);
        
        // 格式：地址单独一行，剩余信息用｜分隔
        message += `📍 **${shortAddr}**\n`;
        message += `   📅 剩余天数：**${remainingDays} 天** ｜ ✨ 剩余笔数：**${remainingUnits} 笔**\n\n`;
        
        // 每个地址一个“续费”按钮，按钮文字带短地址
        keyboard.push([{ text: `🔄 续费 ${shortAddr}`, callback_data: `package_renew_${order.id}` }]);
    }

    keyboard.push([{ text: '➕ 购买新套餐', callback_data: 'package_buy' }]);
    keyboard.push([{ text: '◀️ 返回', callback_data: 'package_back_to_promo' }]);

    await sendUserMessage(bot, chatId, message, { inline_keyboard: keyboard });
}

// ==================== 套餐管理 ====================
async function showPackageDetail(bot, chatId, orderId) {
    const order = await PackageOrder.findByPk(orderId, {
        include: [{ model: Address, as: 'Address' }]
    });
    if (!order) return bot.sendMessage(chatId, '套餐不存在。');

    const remainingDays = getRemainingDays(order);
    const remainingUnits = await getRemainingUnits(order);

    let message = `📊 **套餐明细**\n\n`;
    message += `订单号：${order.orderNo}\n`;
    message += `地址：\`${order.targetAddress}\`\n`;
    message += `剩余天数：${remainingDays} 天\n`;
    message += `剩余笔数：${remainingUnits} 笔\n\n`;

    // 最近使用记录（从 PackageDailyUsage 读取）
    // 使用 order.id 关联（假设 PackageDailyUsage 有 orderId 字段）
    const records = await PackageDailyUsage.findAll({
        where: { orderId: order.id },   // 修改为 orderId
        order: [['date', 'DESC']],
        limit: 30
    });
    if (records.length > 0) {
        message += `**最近使用记录**\n`;
        for (const rec of records) {
            message += `${rec.date.slice(5)}：${rec.usedUnits} 笔\n`;
        }
    } else {
        message += `暂无使用记录\n`;
    }

    const keyboard = {
        inline_keyboard: [
            [{ text: '➕ 续费', callback_data: `package_renew_${order.id}` }],
            [{ text: '🔚 关闭套餐', callback_data: `package_close_${order.id}` }],
            [{ text: '◀️ 返回', callback_data: 'package_back_to_my' }]
        ]
    };
    await sendUserMessage(bot, chatId, message, keyboard);
}

// ==================== 续费 ====================
async function handleRenew(bot, chatId, orderId) {
    // 清除可能残留的续费状态
    userTemp.delete(chatId);

    const order = await PackageOrder.findByPk(orderId);
    if (!order || order.status !== 'active') {
        return bot.sendMessage(chatId, '套餐不存在或已结束。');
    }

    const remainingDays = getRemainingDays(order);
    const remainingUnits = await getRemainingUnits(order);

    const keyboard = {
        inline_keyboard: [
            [{ text: '➕ 续笔数', callback_data: `package_renew_units_${order.id}` }],
            [{ text: '📅 续天数', callback_data: `package_renew_days_${order.id}` }],
            [{ text: '🔚 结束套餐', callback_data: `package_end_${order.id}` }],
            [{ text: '◀️ 返回', callback_data: `package_manage_${order.id}` }]
        ]
    };
    await bot.sendMessage(chatId,
        `📦 套餐续费\n\n` +
        `当前剩余：${remainingDays} 天 / ${remainingUnits} 笔\n` +
        `请选择操作：`,
        { reply_markup: keyboard }
    );
}

// 修改：添加 step 字段以区分续费类型，且先清除旧状态
async function handleRenewUnits(bot, chatId, orderId) {
    // 清除可能存在的旧状态
    userTemp.delete(chatId);
    userTemp.set(chatId, { renewOrderId: orderId, renewType: 'units', step: 'renew_units' });
    await bot.sendMessage(chatId, '请输入要增加的笔数：', { reply_markup: { force_reply: true } });
}

async function handleRenewDays(bot, chatId, orderId) {
    // 清除可能存在的旧状态
    userTemp.delete(chatId);
    userTemp.set(chatId, { renewOrderId: orderId, renewType: 'days', step: 'renew_days' });
    await bot.sendMessage(chatId, '请输入要增加的天数：', { reply_markup: { force_reply: true } });
}

// ==================== 增强版 handleRenewInput ====================
async function handleRenewInput(bot, chatId, user, value) {
    const temp = userTemp.get(chatId);
    if (!temp || !temp.renewOrderId) {
        await bot.sendMessage(chatId, '操作已过期，请重新选择续费方式。');
        userTemp.delete(chatId);
        return;
    }

    const order = await PackageOrder.findByPk(temp.renewOrderId);
    if (!order || order.status !== 'active') {
        userTemp.delete(chatId);
        return bot.sendMessage(chatId, '套餐已失效。');
    }

    // value 已经是数字，无需再转换
    if (isNaN(value) || value <= 0) {
        await bot.sendMessage(chatId, '请输入正整数。', { reply_markup: { force_reply: true } });
        return; // 不清除状态，允许重试
    }

    let cost, updateField, updateValue, catfeeIncrement = null;
    if (temp.renewType === 'units') {
        cost = value * UNIT_PRICE;
        updateField = 'totalUnits';
        updateValue = order.totalUnits + value;
        catfeeIncrement = value * require('../../config/config').ENERGY_PER_UNIT;
    } else {
        cost = value * DAILY_FEE;
        updateField = 'totalDays';
        updateValue = order.totalDays + value;
    }

    const balance = await Balance.findOne({ where: { userId: user.id } });
    const balanceValue = balance ? parseFloat(balance[order.currency === 'TRX' ? 'balance' : 'usdtBalance']) : 0;
    if (balanceValue < cost) {
        await bot.sendMessage(chatId, `余额不足，需要 ${cost} ${order.currency}，当前余额 ${balanceValue} ${order.currency}`);
        return; // 不清除状态，让用户充值后重试
    }

    let transaction;
    try {
        transaction = await sequelize.transaction();

        if (order.currency === 'TRX') {
            await Balance.decrement('balance', { by: cost, where: { userId: user.id }, transaction });
        } else {
            await Balance.decrement('usdtBalance', { by: cost, where: { userId: user.id }, transaction });
        }

        await BalanceLog.create({
            userId: user.id,
            amount: -cost,
            type: 'package_renew',
            description: `${temp.renewType === 'units' ? '续笔数' : '续天数'} ${value}`,
            currency: order.currency
        }, { transaction });

        order[updateField] = updateValue;
        await order.save({ transaction });

        await transaction.commit();
        transaction = null; // 标记事务已提交，避免二次回滚

        if (catfeeIncrement) {
            try {
                await increaseQuota(order.targetAddress, catfeeIncrement);
            } catch (err) {
                logger.error('CatFee 增加配额失败:', err);
                await bot.sendMessage(chatId, '⚠️ 续费成功但 CatFee 配额更新失败，请联系客服。');
                notifyAdmin(`用户 ${user.telegramId} 续费笔数后 CatFee 配额更新失败: ${err.message}`);
            }
        }

        userTemp.delete(chatId);
        await bot.sendMessage(chatId, `✅ 续费成功！新增 ${value} ${temp.renewType === 'units' ? '笔' : '天'}。`);
        // 重新显示套餐详情
        await showPackageDetail(bot, chatId, order.id);

    } catch (err) {
        // 仅在事务尚未提交且未结束时回滚
        if (transaction && !transaction.finished) {
            await transaction.rollback();
        }
        logger.error('续费失败:', err);
        await bot.sendMessage(chatId, '❌ 续费失败，请稍后重试。');
        notifyAdmin(`用户 ${user.telegramId} 续费失败: ${err.message}`);
        // 失败时清除状态，避免残留
        userTemp.delete(chatId);
    }
}

async function handleRenewNew(bot, chatId, orderId) {
    const order = await PackageOrder.findByPk(orderId);
    if (!order || order.status !== 'active') return;

    const user = await User.findByPk(order.userId);
    const refundAmount = await refundOrder(order, user, bot);
    if (refundAmount > 0) {
        await bot.sendMessage(chatId, `💰 已退款 ${refundAmount} ${order.currency}。`);
    }
    await showPromo(bot, chatId);
}

// ==================== 关闭套餐 ====================
async function handleClosePackage(bot, chatId, orderId) {
    const order = await PackageOrder.findByPk(orderId);
    if (!order || order.status !== 'active') {
        return bot.sendMessage(chatId, '套餐不存在或已结束。');
    }

    const user = await User.findByPk(order.userId);
    const refundAmount = await refundOrder(order, user, bot);
    try {
        await disableBasicOrder(order.targetAddress);
    } catch (err) {
        logger.error('关闭 CatFee 套餐失败:', err);
    }
    // 注意：refundOrder 内部已经发送了退款通知，这里不再重复
}

// ==================== 主入口 ====================
module.exports = async (bot, msg) => {
    botInstance = bot;
    const chatId = msg.chat.id;
    const telegramId = msg.from.id.toString();

    const user = await User.findOne({ where: { telegramId } });
    if (!user) {
        return bot.sendMessage(chatId, '请先使用 /bind 绑定您的TRON地址。');
    }

    await showPromo(bot, chatId);
};

// 导出内部函数供回调使用
module.exports.showPromo = showPromo;
module.exports.startPurchase = startPurchase;
module.exports.handleDaysInput = handleDaysInput;
module.exports.handleUnitsInput = handleUnitsInput;
module.exports.handleAddressSelected = handleAddressSelected;
module.exports.handlePayBalance = handlePayBalance;
module.exports.handleBackToUnits = handleBackToUnits;
module.exports.handleSelectAddress = handleSelectAddress;
module.exports.showMyPackages = showMyPackages;
module.exports.showPackageDetail = showPackageDetail;
module.exports.handleRenew = handleRenew;
module.exports.handleRenewUnits = handleRenewUnits;
module.exports.handleRenewDays = handleRenewDays;
module.exports.handleRenewInput = handleRenewInput;
module.exports.handleRenewNew = handleRenewNew;
module.exports.handleClosePackage = handleClosePackage;

// 导出 userTemp，供 index.js 等模块检查用户输入状态
module.exports.userTemp = userTemp;