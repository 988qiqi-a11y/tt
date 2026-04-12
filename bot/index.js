const TelegramBot = require('node-telegram-bot-api');
const { TELEGRAM_BOT_TOKEN } = require('../config/config');
const { handleStart, handleSell, handleBuy, handleConfirm, handleCancel, handleBalance } = require('./handlers');
const { PLATFORM_ADDRESS } = require('../config/config');
const { User, Balance, ServiceOrder, sequelize, Address } = require('../database');
const exchangeRate = require('../utils/exchangeRate');
const PQueue = require('p-queue').default;
const { purchasePremium } = require('../services/fragmentPremium');
const { purchaseStars } = require('../services/fragmentStars');
const logger = require('../utils/logger');

// ========== 导入笔数套餐的临时状态 ==========
const packageHandler = require('./handlers/package');
const userTemp = packageHandler.userTemp;

// 定义 sleep 函数
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const bot = new TelegramBot(TELEGRAM_BOT_TOKEN, { polling: true });

// 用于标记当前正在绑定地址的用户
const bindingUsers = new Set();

// ========== 全局队列和浏览器 ==========
const purchaseQueue = new PQueue({ concurrency: 1 });

// 获取全局浏览器实例（由 index.js 启动）
async function getBrowser() {
  if (global.browser) {
    console.log(`✅ 使用已存在的浏览器实例`);
    return global.browser;
  }
  console.log(`⏳ 等待浏览器启动...`);
  while (!global.browser) {
    await sleep(500);
  }
  console.log(`✅ 浏览器已启动，继续执行`);
  return global.browser;
}

// ========== 管理员通知 ==========
const ADMIN_ID = process.env.ADMIN_TELEGRAM_ID;
function notifyAdmin(text) {
  if (ADMIN_ID) {
    bot.sendMessage(ADMIN_ID, text).catch(console.error);
  }
}

// 机器人启动时尝试连接浏览器（仅用于预检）
(async () => {
  try {
    await getBrowser();
  } catch (err) {
    // 忽略，后续购买时会再次尝试连接
  }
})();

// 注册文本命令
bot.onText(/\/start/, (msg) => handleStart(bot, msg));
bot.onText(/\/sell/, (msg) => handleSell(bot, msg));
bot.onText(/\/buy/, (msg) => handleBuy(bot, msg));
bot.onText(/\/confirm/, (msg) => handleConfirm(bot, msg));
bot.onText(/\/cancel/, (msg) => handleCancel(bot, msg));
bot.onText(/\/balance/, (msg) => handleBalance(bot, msg));
bot.onText(/\/bind/, (msg) => require('./handlers/bind')(bot, msg));
bot.onText(/\/recharge/, (msg) => require('./handlers/recharge')(bot, msg));
bot.onText(/\/admin_balance/, (msg) => require('./handlers/adminBalance')(bot, msg));
bot.onText(/\/admin_reset_user/, (msg) => require('./handlers/adminResetUser')(bot, msg));

// 处理自定义键盘按钮点击（普通文本消息）
bot.on('message', async (msg) => {
  if (msg.text && msg.text.startsWith('/')) return;
  if (!msg.text) return;

  const chatId = msg.chat.id;

  // ========== 优先处理正在进行的笔数套餐交互 ==========
  if (userTemp.has(chatId)) {
    const state = userTemp.get(chatId);
    const user = await User.findOne({ where: { telegramId: chatId.toString() } });
    if (!user) {
      // 用户不存在，清除状态，继续执行后面的菜单处理
      userTemp.delete(chatId);
      global.pendingPackageInputs?.delete(chatId);
    } else {
      // 通用数字提取（移除所有非数字）
      const rawText = msg.text.trim();
      const digitsOnly = rawText.replace(/[^\d]/g, '');

      if (state.step === 'await_days') {
        if (!digitsOnly) {
          // 没有数字，清除状态，让消息继续
          userTemp.delete(chatId);
          global.pendingPackageInputs?.delete(chatId);
          // 不 return，让代码继续执行下面的菜单匹配
        } else {
          const numberValue = parseInt(digitsOnly, 10);
          if (isNaN(numberValue) || numberValue <= 0) {
            await bot.sendMessage(chatId, '天数必须是正整数，请重新输入：', { reply_markup: { force_reply: true } });
            return;
          }
          await packageHandler.handleDaysInput(bot, chatId, user, numberValue);
          return;
        }
      } else if (state.step === 'await_units') {
        if (!digitsOnly) {
          userTemp.delete(chatId);
          global.pendingPackageInputs?.delete(chatId);
          // 不 return，让消息继续
        } else {
          const numberValue = parseInt(digitsOnly, 10);
          if (isNaN(numberValue) || numberValue <= 0) {
            await bot.sendMessage(chatId, '笔数必须是正整数，请重新输入：', { reply_markup: { force_reply: true } });
            return;
          }
          await packageHandler.handleUnitsInput(bot, chatId, user, numberValue);
          return;
        }
      } else if (state.step === 'renew_units' || state.step === 'renew_days') {
        if (!digitsOnly) {
          // 没有数字，清除状态，让消息继续
          userTemp.delete(chatId);
          global.pendingPackageInputs?.delete(chatId);
          // 不 return，让消息继续
        } else {
          const numberValue = parseInt(digitsOnly, 10);
          if (isNaN(numberValue) || numberValue <= 0) {
            await bot.sendMessage(chatId, '请输入正整数。', { reply_markup: { force_reply: true } });
            return;
          }
          await packageHandler.handleRenewInput(bot, chatId, user, numberValue);
          return;
        }
      } else {
        // 未知状态，清除
        userTemp.delete(chatId);
      }
    }
    // 如果用户不存在或输入无效，清除状态后继续执行下面的菜单处理（不 return）
  }

  // 如果用户正在绑定地址流程中，优先处理绑定
  if (bindingUsers.has(chatId)) {
    bindingUsers.delete(chatId);
    const address = msg.text.trim();
    if (!address.startsWith('T') || address.length < 30) {
      return bot.sendMessage(chatId, '地址格式不正确，请重新输入。');
    }
    const { addAddress } = require('./handlers/bind');
    const user = await User.findOne({ where: { telegramId: chatId.toString() } });
    if (!user) {
      return bot.sendMessage(chatId, '用户不存在，请先使用 /start 激活。');
    }
    const result = await addAddress(user.id, chatId.toString(), address, false, bot);
    await bot.sendMessage(chatId, result.message);
    if (result.success) {
      // 优先处理新的购买流程（pendingPackageSelection）
      if (global.pendingPackageSelection) {
        const { days, units } = global.pendingPackageSelection;
        delete global.pendingPackageSelection;
        // 获取刚绑定的地址（最新的）
        const newAddress = await Address.findOne({ where: { userId: user.id, address }, order: [['createdAt', 'DESC']] });
        if (newAddress) {
          await require('./handlers/package').handleAddressSelected(bot, chatId, days, units, newAddress.id);
        } else {
          await bot.sendMessage(chatId, '地址绑定成功，但未能自动选择，请重新购买套餐。');
        }
        return;
      }
      // 旧流程：购买套餐时添加地址，自动关联
      if (global.pendingPackageOrderId) {
        const orderId = global.pendingPackageOrderId;
        delete global.pendingPackageOrderId;
        const addressRecord = await Address.findOne({ where: { userId: user.id, address } });
        if (addressRecord) {
          await require('./handlers/package').handleSelectAddress(bot, chatId, orderId, addressRecord.id);
        } else {
          await bot.sendMessage(chatId, '地址添加成功，但无法获取地址ID，请重新选择套餐。');
        }
      } else {
        await require('./handlers/profile')(bot, chatId);
      }
    }
    return;
  }

  // 跳过用户对机器人的回复消息（多步交互）
  if (msg.reply_to_message && msg.reply_to_message.from && msg.reply_to_message.from.is_bot) {
    return;
  }

  const text = msg.text.trim();

  // 处理 USDT 查询：支持 20U 或 20 两种格式
  let usdtAmount = null;
  const uMatch = text.match(/^(\d+(?:\.\d+)?)U?$/i);
  if (uMatch) {
    usdtAmount = parseFloat(uMatch[1]);
  }

  if (usdtAmount !== null) {
    try {
      const trx = await exchangeRate.getTrxFromUsdt(usdtAmount);
      await bot.sendMessage(chatId, `📈 ${usdtAmount} USDT 当前可兑换 **${trx} TRX**。`);
    } catch (err) {
      await bot.sendMessage(chatId, '❌ 获取汇率失败，请稍后重试。');
    }
    return;
  }

  switch (text) {
    case '⚡ 能量闪租':
      await require('./handlers/energyRent')(bot, chatId);
      break;
    case '💱 兑换TRX':
      await require('./handlers/swap')(bot, chatId);
      break;
    case '⭐ 飞机会员':
      await require('./handlers/premium')(bot, { chat: { id: chatId }, from: { id: msg.from.id } });
      break;
    case '📦 笔数套餐':
      await require('./handlers/package')(bot, { chat: { id: chatId }, from: { id: msg.from.id } });
      break;
    case '💰 出售能量':
      await require('./handlers/sellEnergy')(bot, chatId);
      break;
    case '👤 个人中心':
      await require('./handlers/profile')(bot, chatId);
      break;
    case '🛠️ 实用工具':
      await require('./handlers/tools')(bot, chatId);
      break;
    case '❓ 帮助/客服':
      await require('./handlers/help')(bot, chatId);
      break;
    default:
      await bot.sendMessage(chatId, '请输入有效选项或使用 /start 重新开始。');
  }
});

// 处理内联键盘回调
bot.on('callback_query', async (callbackQuery) => {
  const chatId = callbackQuery.message.chat.id;
  const data = callbackQuery.data;

  // ========== 笔数套餐回调处理（保持不变） ==========
  if (data === 'package_buy') {
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/package').startPurchase(bot, chatId);
    return;
  }
  if (data === 'package_my') {
    await bot.answerCallbackQuery(callbackQuery.id);
    const user = await User.findOne({ where: { telegramId: chatId.toString() } });
    if (!user) return bot.sendMessage(chatId, '请先绑定地址。');
    await require('./handlers/package').showMyPackages(bot, chatId, user);
    return;
  }
  if (data === 'package_close_promo') {
    await bot.answerCallbackQuery(callbackQuery.id);
    await bot.deleteMessage(chatId, callbackQuery.message.message_id);
    return;
  }
  if (data === 'package_back_to_units') {
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/package').handleBackToUnits(bot, chatId);
    return;
  }
  if (data === 'package_back_to_promo') {
    await bot.answerCallbackQuery(callbackQuery.id);
    userTemp.delete(chatId);
    global.pendingPackageInputs.delete(chatId);
    await require('./handlers/package').showPromo(bot, chatId);
    return;
  }
  if (data === 'package_back_to_my') {
    await bot.answerCallbackQuery(callbackQuery.id);
    const user = await User.findOne({ where: { telegramId: chatId.toString() } });
    if (!user) return bot.sendMessage(chatId, '请先绑定地址。');
    await require('./handlers/package').showMyPackages(bot, chatId, user);
    return;
  }
  if (data.startsWith('package_manage_')) {
    const orderId = parseInt(data.split('_')[2]);
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/package').showPackageDetail(bot, chatId, orderId);
    return;
  }
  if (data.startsWith('package_renew_') && !data.includes('_units_') && !data.includes('_days_')) {
    const orderId = parseInt(data.split('_')[2]);
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/package').handleRenew(bot, chatId, orderId);
    return;
  }
  if (data.startsWith('package_renew_units_')) {
    const orderId = parseInt(data.split('_')[3]);
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/package').handleRenewUnits(bot, chatId, orderId);
    return;
  }
  if (data.startsWith('package_renew_days_')) {
    const orderId = parseInt(data.split('_')[3]);
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/package').handleRenewDays(bot, chatId, orderId);
    return;
  }
  if (data.startsWith('package_renew_new_')) {
    const orderId = parseInt(data.split('_')[3]);
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/package').handleRenewNew(bot, chatId, orderId);
    return;
  }
  if (data.startsWith('package_close_')) {
    const orderId = parseInt(data.split('_')[2]);
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/package').handleClosePackage(bot, chatId, orderId);
    return;
  }
  if (data.startsWith('package_end_')) {
    const orderId = parseInt(data.split('_')[2]);
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/package').handleClosePackage(bot, chatId, orderId);
    return;
  }
  if (data.startsWith('package_select_addr_')) {
    const parts = data.split('_');
    const days = parseInt(parts[3]);
    const units = parseInt(parts[4]);
    const addressId = parseInt(parts[5]);
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/package').handleAddressSelected(bot, chatId, days, units, addressId);
    return;
  }
  if (data.startsWith('package_pay_balance_')) {
    const parts = data.split('_');
    const days = parseInt(parts[3]);
    const units = parseInt(parts[4]);
    await bot.answerCallbackQuery(callbackQuery.id);
    const user = await User.findOne({ where: { telegramId: chatId.toString() } });
    if (!user) return bot.sendMessage(chatId, '请先绑定地址。');
    await require('./handlers/package').handlePayBalance(bot, chatId, user, days, units);
    return;
  }
  if (data.startsWith('package_add_addr_')) {
    const parts = data.split('_');
    const days = parseInt(parts[3]);
    const units = parseInt(parts[4]);
    await bot.answerCallbackQuery(callbackQuery.id);
    bindingUsers.add(chatId);
    global.pendingPackageSelection = { days, units };
    await bot.sendMessage(chatId, '请发送您要绑定的 TRON 地址（以 T 开头）：');
    return;
  }

  // ========== 飞机会员回调处理（修改后） ==========
  if (data === 'premium_buy_membership') {
    await require('./handlers/premium').handleBuyMembership(bot, callbackQuery);
    return;
  }
  if (data === 'premium_buy_stars') {
    await require('./handlers/premium').handleBuyStars(bot, callbackQuery);
    return;
  }
  if (data === 'premium_duration_3' || data === 'premium_duration_6' || data === 'premium_duration_12') {
    const duration = data.split('_')[2];
    await require('./handlers/premium').handleDuration(bot, callbackQuery, duration);
    return;
  }
  const confirmMatch = data.match(/^premium_confirm_(\d+)$/);
  if (confirmMatch) {
    await require('./handlers/premium').handleConfirm(bot, callbackQuery);
    return;
  }
  const payUsdtMatch = data.match(/^premium_pay_usdt_(.+)$/);
  if (payUsdtMatch) {
    const orderNo = payUsdtMatch[1];
    await require('./handlers/premium').handlePayUsdt(bot, callbackQuery, orderNo);
    return;
  }
  const payBalanceMatch = data.match(/^premium_pay_balance_(.+)$/);
  if (payBalanceMatch) {
    const orderNo = payBalanceMatch[1];
    await require('./handlers/premium').handlePayBalance(bot, callbackQuery, orderNo);
    return;
  }
  if (data === 'premium_back') {
    await require('./handlers/premium').handleBack(bot, callbackQuery);
    return;
  }
  if (data === 'premium_back_to_input') {
    await require('./handlers/premium').handleBackToInput(bot, callbackQuery);
    return;
  }

  // ========== 原有正则匹配 ==========
  // 充值预设金额
  const presetMatch = data.match(/^recharge_(TRX|USDT)_(\d+)$/);
  if (presetMatch) {
    userTemp.delete(chatId);
    const currency = presetMatch[1];
    const amount = parseInt(presetMatch[2]);
    await bot.answerCallbackQuery(callbackQuery.id);
    const user = await User.findOne({ where: { telegramId: chatId.toString() } });
    if (!user) return bot.sendMessage(chatId, '请先绑定地址。');
    await require('./handlers/recharge').handlePresetAmount(bot, chatId, user, currency, amount);
    return;
  }

  // 自定义金额
  const customMatch = data.match(/^recharge_(TRX|USDT)_custom$/);
  if (customMatch) {
    userTemp.delete(chatId);
    const currency = customMatch[1];
    await bot.answerCallbackQuery(callbackQuery.id);
    const user = await User.findOne({ where: { telegramId: chatId.toString() } });
    if (!user) return bot.sendMessage(chatId, '请先绑定地址。');
    await require('./handlers/recharge').handleCustomAmount(bot, chatId, user, currency);
    return;
  }

  // 地址管理
  const addrViewMatch = data.match(/^addr_view_(\d+)$/);
  if (addrViewMatch) {
    userTemp.delete(chatId);
    const id = addrViewMatch[1];
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/profile').handleAddressView(bot, chatId, id);
    return;
  }
  const addrDefaultMatch = data.match(/^addr_default_(\d+)$/);
  if (addrDefaultMatch) {
    userTemp.delete(chatId);
    const id = addrDefaultMatch[1];
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/profile').handleSetDefault(bot, chatId, id);
    return;
  }
  const addrUnbindMatch = data.match(/^addr_unbind_(\d+)$/);
  if (addrUnbindMatch) {
    userTemp.delete(chatId);
    const id = addrUnbindMatch[1];
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/profile').handleUnbind(bot, chatId, id);
    return;
  }

  // 使用已绑定的地址（通过地址ID）
  const useAddrMatch = data.match(/^pay_use_addr_(\d+)$/);
  if (useAddrMatch) {
    userTemp.delete(chatId);
    const addressId = useAddrMatch[1];
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/balancePay').handleUseAddress(bot, chatId, addressId);
    return;
  }

  // 切换币种
  if (data === 'recharge_switch_to_trx') {
    userTemp.delete(chatId);
    await bot.answerCallbackQuery(callbackQuery.id);
    const user = await User.findOne({ where: { telegramId: chatId.toString() } });
    if (!user) return bot.sendMessage(chatId, '请先绑定地址。');
    await require('./handlers/recharge').handleTrx(bot, chatId, user);
    return;
  }
  if (data === 'recharge_switch_to_usdt') {
    userTemp.delete(chatId);
    await bot.answerCallbackQuery(callbackQuery.id);
    const user = await User.findOne({ where: { telegramId: chatId.toString() } });
    if (!user) return bot.sendMessage(chatId, '请先绑定地址。');
    await require('./handlers/recharge').handleUsdt(bot, chatId, user);
    return;
  }

  // 会员确认回调（正则）- 已由上方 premium 分支处理，此处不再重复
  // 兑换确认回调（正则）
  const swapConfirmMatch = data.match(/^swap_confirm_(trx|usdt)_([\d.]+)_([\d.]+)$/);
  if (swapConfirmMatch) {
    userTemp.delete(chatId);
    const direction = swapConfirmMatch[1] === 'trx' ? 'trx_to_usdt' : 'usdt_to_trx';
    const fromAmount = parseFloat(swapConfirmMatch[2]);
    const toAmount = parseFloat(swapConfirmMatch[3]);
    await bot.answerCallbackQuery(callbackQuery.id);
    await require('./handlers/swapCurrency').handleConfirm(bot, chatId, direction, fromAmount, toAmount);
    return;
  }

  // ========== 飞机会员余额支付（整合新服务） - 已由上方 premium 分支处理 ==========
  // 注意：原有的 premium_pay_balance_ 分支已被 premium 分支中的 handlePayBalance 覆盖，因此需删除下面这段旧代码，避免冲突。
  // 以下是删除的部分（原代码中的 premium_pay_balance_ 和 premium_pay_usdt_ 分支应移除，因为已在上方处理）

  // ========== 固定回调 switch ==========
  switch (data) {
    case 'energy_balance_pay':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await require('./handlers/balancePay')(bot, chatId);
      break;

    case 'premium_back_to_input':
      // 已由 premium 分支处理，此处删除
      break;

    case 'energy_help':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await bot.sendMessage(chatId, '请联系客服 @your_support 获取帮助。');
      break;

    case 'pay_use_bound':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await require('./handlers/balancePay').handleUseBound(bot, chatId);
      break;

    case 'pay_enter_new':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await require('./handlers/balancePay').handleEnterNew(bot, chatId);
      break;

    case 'copy_address':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await bot.sendMessage(chatId, `充值地址：\n\`${PLATFORM_ADDRESS}\``, { parse_mode: 'Markdown' });
      break;

    case 'profile_bind':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      bindingUsers.add(chatId);
      await bot.sendMessage(chatId, '请发送您要绑定的 TRON 地址（以 T 开头）：');
      break;

    case 'profile_deposit':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await require('./handlers/recharge')(bot, { chat: { id: chatId }, from: { id: callbackQuery.from.id } });
      break;

    case 'menu_back':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await require('./handlers/start')(bot, { chat: { id: chatId } });
      break;

    case 'tool_price':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await require('./handlers/tools').handlePrice(bot, chatId);
      break;

    case 'tool_dev':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id, { text: '功能开发中' });
      break;

    case 'recharge_switch':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      const userSwitch = await User.findOne({ where: { telegramId: chatId.toString() } });
      if (!userSwitch) return bot.sendMessage(chatId, '请先绑定地址。');
      await require('./handlers/recharge').handleTrx(bot, chatId, userSwitch);
      break;

    case 'menu_back_to_profile':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await require('./handlers/profile')(bot, chatId);
      break;

    case 'close_swap':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await bot.sendMessage(chatId, '已关闭。');
      await bot.deleteMessage(chatId, callbackQuery.message.message_id);
      await require('./handlers/start')(bot, { chat: { id: chatId } });
      break;

    // 飞机会员固定回调 - 已由 premium 分支处理，此处注释或删除
    // case 'premium_buy_membership':
    //   ...
    // 其余类似

    // 兑换相关回调
    case 'profile_swap':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await require('./handlers/swapCurrency')(bot, chatId);
      break;

    case 'swap_trx_to_usdt':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await require('./handlers/swapCurrency').handleTrxToUsdt(bot, chatId);
      break;

    case 'swap_usdt_to_trx':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await require('./handlers/swapCurrency').handleUsdtToTrx(bot, chatId);
      break;

    case 'profile_back':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      await require('./handlers/swapCurrency').handleBack(bot, chatId);
      break;

    case 'ignore':
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id);
      break;

    default:
      userTemp.delete(chatId);
      await bot.answerCallbackQuery(callbackQuery.id, { text: '未知操作' });
  }
});

module.exports = bot;