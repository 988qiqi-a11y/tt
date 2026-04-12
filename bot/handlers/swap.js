const config = require('../../config/config');
const { getTrxUsdtRate, getTrxFromUsdt } = require('../../utils/exchangeRate');
const path = require('path');
const fs = require('fs');

module.exports = async (bot, chatId) => {
  // 图片路径（本地文件）
  const imagePath = path.join(__dirname, '../graph/TRX1.jpg');

  let rateText = '无法获取实时汇率，请稍后重试。';
  let displayRate = '--';
  try {
    const rate = await getTrxUsdtRate(); // rate = 1 TRX = ? USDT
    // 计算 1 USDT 实际可得的 TRX（扣除手续费后）
    const trxPerUsdt = await getTrxFromUsdt(1);
    displayRate = trxPerUsdt.toFixed(4);
    rateText = `📈 实时汇率：1 USDT = ${displayRate} TRX（已含手续费）`;
  } catch (err) {
    console.error('获取汇率失败:', err);
  }

  const caption = 
    `💱 **USDT → TRX 自动兑换**\n\n` +
    `${rateText}\n\n` +
    `**自动兑换地址:**\n` +
    `\`${config.SWAP_MONITOR_ADDRESS}\`\n` +
    `（点击地址即可复制）\n\n` +
    `🔸 进U即兑，全自动返TRX，1U起兑\n` +
    `❗️请勿使用交易所或中心化钱包转账\n\n` +
    `📈 **实时汇率查询**\n` +
    `输入 \`20U\` 或 \`20\` 即可计算可得 TRX。`;

  const keyboard = {
    inline_keyboard: [
      [{ text: '❌ 关闭', callback_data: 'close_swap' }]
    ]
  };

  // 检查图片是否存在，如果不存在则发送纯文本
  if (fs.existsSync(imagePath)) {
    await bot.sendPhoto(chatId, imagePath, {
      caption: caption,
      parse_mode: 'Markdown',
      reply_markup: keyboard
    });
  } else {
    console.warn(`图片文件不存在: ${imagePath}，发送纯文本消息`);
    await bot.sendMessage(chatId, caption, {
      parse_mode: 'Markdown',
      reply_markup: keyboard
    });
  }
};