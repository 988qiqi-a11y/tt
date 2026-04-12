module.exports = async (bot, msg) => {
  const chatId = msg.chat.id;
  bot.sendMessage(chatId, '购买功能正在开发中，敬请期待。');
};