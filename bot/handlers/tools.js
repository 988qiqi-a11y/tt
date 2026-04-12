const axios = require('axios');

// 主工具菜单
module.exports = async (bot, chatId) => {
  const keyboard = {
    inline_keyboard: [
      [
        { text: '1️⃣ 今日U价', callback_data: 'tool_price' },
        { text: '2️⃣ 开发中', callback_data: 'tool_dev' },
        { text: '3️⃣ 开发中', callback_data: 'tool_dev' }
      ],
      [
        { text: '4️⃣ 开发中', callback_data: 'tool_dev' },
        { text: '5️⃣ 开发中', callback_data: 'tool_dev' },
        { text: '6️⃣ 开发中', callback_data: 'tool_dev' }
      ],
      [
        { text: '7️⃣ 开发中', callback_data: 'tool_dev' },
        { text: '8️⃣ 开发中', callback_data: 'tool_dev' },
        { text: '9️⃣ 开发中', callback_data: 'tool_dev' }
      ],
      [{ text: '◀️ 返回主菜单', callback_data: 'menu_back' }]
    ]
  };

  await bot.sendMessage(
    chatId,
    '🔧 **实用工具**\n请选择：',
    {
      parse_mode: 'Markdown',
      reply_markup: keyboard
    }
  );
};

// 处理价格查询
async function handlePrice(bot, chatId) {
  try {
    // 调用欧易 API 获取 TRX/USDT 价格
    const response = await axios.get('https://www.okx.com/api/v5/market/ticker?instId=TRX-USDT');
    const price = response.data.data[0].last;
    await bot.sendMessage(chatId, `📈 当前 USDT/TRX 价格：**${price}**`, { parse_mode: 'Markdown' });
  } catch (error) {
    console.error('价格获取失败:', error);
    await bot.sendMessage(chatId, '❌ 价格获取失败，请稍后重试。');
  }
}

module.exports.handlePrice = handlePrice;