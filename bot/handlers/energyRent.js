const config = require('../../config/config');
const path = require('path');

module.exports = async (bot, chatId) => {
  const imagePath = path.join(__dirname, '../graph/loog1.jpg');

  const caption = 
    `**🔋 能量闪租**\n\n` +
    `**🔸 转账  2.0 TRX =  1 笔能量**\n` +
    `**🔸 转账  4.0 TRX =  2 笔能量**\n\n` +
    `**✨ 单笔 2.0 TRX，以此类推，最大 10 笔**\n` +
    `**1. 向无U地址转账，需要双倍能量。**\n` +
    `**2. 请在1小时内转账，否则过期回收。**\n\n` +
    `**🔸 闪租能量收款地址（认准唯一地址10个W）**\n` +
    `**地址：TPnHGPskNTZLseuHfrm8wSAyWwwwwwwwww**\n` +  // 硬编码地址，已修正格式
    `**点击下方地址即可自动复制**\n\n` +
    `**\`${config.PLATFORM_ADDRESSA}\`**\n\n` +  // 变量地址（如需保留）
    `➖➖➖➖➖➖➖➖➖\n\n` +
    `**📦 如您长期使用可以点击充值额！**\n` +
    `**📦 如您大量需求可以点击笔数套餐！**\n` +
    `**🤝 合作/代理/疑问联系客服: @QQQQQQ2**`;

  await bot.sendPhoto(chatId, imagePath, {
    caption: caption,
    parse_mode: 'Markdown'
  });
};