module.exports = async (bot, msg) => {
  const chatId = msg.chat.id;

 const keyboard = {
  keyboard: [
    // 第一行：3个按钮
    [
      { text: '⚡ 能量闪租' },
      { text: '💱 兑换TRX' },
      { text: '⭐ 飞机会员' }  // 新增功能1
    ],
    // 第二行：3个按钮
    [
      { text: '📦 笔数套餐' },
      { text: '💰 出售能量' },  // 新增功能2
      { text: '👤 个人中心' }
    ],
    // 第三行：2个按钮
    [
      { text: '🛠️ 实用工具' },
      { text: '❓ 帮助/客服' }
    ]
  ],
  resize_keyboard: true,
  one_time_keyboard: false,
  selective: false
};

  await bot.sendMessage(
    chatId,
    '欢迎使用 TRX 能量机器人！请选择功能：',
    { reply_markup: keyboard }
  );
};