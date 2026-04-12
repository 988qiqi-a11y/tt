const { User, Balance, Address, PackageOrder } = require('../../database');
const path = require('path');
const fs = require('fs');

// ========== 视频 file_id 缓存（内存） ==========
const videoFileIdCache = new Map();

module.exports = async (bot, chatId) => {
    const user = await User.findOne({ where: { telegramId: chatId.toString() } });
    if (!user) {
        return bot.sendMessage(chatId, '请先使用 /start 激活账号。');
    }

    const balance = await Balance.findOne({ where: { userId: user.id } });
    const trxBalance = balance ? parseFloat(balance.balance).toFixed(2) : '0.00';
    const usdtBalance = balance ? parseFloat(balance.usdtBalance).toFixed(2) : '0.00';

    const addresses = await Address.findAll({ where: { userId: user.id } });

    let message = `👤 **个人中心**\n\n`;
    message += `🆔 Telegram ID: \`${chatId}\`\n`;
    message += `💰 TRX 余额: **${trxBalance} TRX**\n`;
    message += `💵 USDT 余额: **${usdtBalance} USDT**\n\n`;
    message += `📌 **已绑定地址**：\n`;

    const inlineKeyboard = [];

    for (const addr of addresses) {
        const shortAddr = addr.address.slice(0, 6) + '...' + addr.address.slice(-4);
        const defaultMark = addr.isDefault ? '⭐ ' : '';
        message += `- ${defaultMark}${shortAddr}\n`;

        // 每个地址两个按钮：查看 / 解绑
        inlineKeyboard.push([
            { text: `📍 ${shortAddr} 查看`, callback_data: `addr_view_${addr.id}` },
            { text: `❌ 解绑`, callback_data: `addr_unbind_${addr.id}` }
        ]);
    }

    if (addresses.length === 0) {
        message += `（暂无绑定地址）\n`;
    }

    inlineKeyboard.push([
        { text: '➕ 绑定新地址', callback_data: 'profile_bind' },
        { text: '💵 充值', callback_data: 'profile_deposit' }
    ]);
    inlineKeyboard.push([
        { text: '💱 TRX ⇄ USDT 兑换', callback_data: 'profile_swap' }
    ]);
    inlineKeyboard.push([
        { text: '◀️ 返回主菜单', callback_data: 'menu_back' }
    ]);

    // 发送视频或纯文本（原有逻辑不变）
    const videoPath = path.join(__dirname, '../graph/sp1.mp4');
    const fileName = path.basename(videoPath);

    const trySendVideoWithCaption = async () => {
        let fileId = videoFileIdCache.get(fileName);
        if (fileId) {
            try {
                await bot.sendVideo(chatId, fileId, {
                    caption: message,
                    parse_mode: 'Markdown',
                    reply_markup: { inline_keyboard: inlineKeyboard }
                });
                return true;
            } catch (err) {
                console.error(`使用缓存 file_id 发送视频失败: ${err.message}`);
                videoFileIdCache.delete(fileName);
            }
        }

        if (fs.existsSync(videoPath)) {
            try {
                const sent = await bot.sendVideo(chatId, videoPath, {
                    caption: message,
                    parse_mode: 'Markdown',
                    reply_markup: { inline_keyboard: inlineKeyboard }
                });
                if (sent.video && sent.video.file_id) {
                    videoFileIdCache.set(fileName, sent.video.file_id);
                }
                return true;
            } catch (err) {
                console.error(`发送本地视频失败: ${err.message}`);
            }
        }
        return false;
    };

    const videoSent = await trySendVideoWithCaption();
    if (!videoSent) {
        await bot.sendMessage(chatId, message, {
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: inlineKeyboard }
        });
    }
};

// 地址解绑处理函数
module.exports.handleUnbind = async (bot, chatId, addressId) => {
    const address = await Address.findByPk(addressId);
    if (!address) {
        return bot.sendMessage(chatId, '地址不存在。');
    }

    // 检查地址是否有活跃套餐
    const activePackage = await PackageOrder.findOne({
        where: { addressId, status: 'active' }
    });
    if (activePackage) {
        return bot.sendMessage(chatId, '❌ 该地址有活跃套餐，请先关闭套餐后再解绑。');
    }

    await address.destroy();
    await bot.sendMessage(chatId, '✅ 地址已解绑。');
    // 刷新个人中心
    await module.exports(bot, chatId);
};