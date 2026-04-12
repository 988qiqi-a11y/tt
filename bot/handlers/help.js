module.exports = async (bot, chatId) => {
  const helpText = `
❓ **帮助中心**

欢迎使用 TRX 能量机器人！

**常用命令**：
/start - 显示主菜单
/bind <TRON地址> - 绑定您的TRON地址

**功能说明**：
- 🔋 能量租赁：购买临时能量（2 TRX/份，2小时）
- 💱 TRX闪兑：USDT与TRX兑换（即将上线）
- ⭐ 飞机会员：Telegram会员服务（即将上线）
- 📦 笔数套餐：长期能量套餐（即将上线）
- 💰 出售能量：成为能量供应商（即将上线）
- 👤 个人中心：查看余额、绑定地址、充值
- 🛠️ 实用工具：U价查询等

**联系方式**：
客服：@your_support
官方群：t.me/your_group

更多功能，敬请期待！
  `;
  await bot.sendMessage(chatId, helpText, { parse_mode: 'Markdown' });
};