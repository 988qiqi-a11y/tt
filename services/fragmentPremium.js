const puppeteer = require('puppeteer');
const { sleep } = require('./utils');
const { waitAndClick, waitAndType } = require('./pageUtils');
const { sendTonTransaction } = require('./utils');

/**
 * 获取会员支付信息（内部函数）
 */
async function getPremiumPaymentInfo(username, months, browser) {
  console.log(`🔍 进入 getPremiumPaymentInfo，用户名: ${username}, 月数: ${months}`);
  
  const page = await browser.newPage();
  try {
    console.log('🌐 正在加载会员购买页面...');
    await page.goto('https://fragment.com/premium/gift', { waitUntil: 'networkidle2' });
    await sleep(8000);

    // 选择器
    const usernameSelector = '#aj_content > main > form > div:nth-child(2) > div.icon-before.icon-search.tm-field.tm-search-field.js-premium-search-field > input';
    let durationSelector;
    switch (months) {
      case 12: durationSelector = '#aj_content > main > form > div:nth-child(3) > div > div > label:nth-child(1) > div > div.tm-radio-label'; break;
      case 6:  durationSelector = '#aj_content > main > form > div:nth-child(3) > div > div > label:nth-child(2) > div > div.tm-radio-label'; break;
      case 3:  durationSelector = '#aj_content > main > form > div:nth-child(3) > div > div > label:nth-child(3) > div > div.tm-radio-label'; break;
      default: throw new Error('不支持的月数');
    }
    const firstConfirmSelector = '#aj_content > main > div > button';
    const popupConditionSelector = '#aj_content > div > div > div > section > div > div > div.preview-sender-text';
    const finalConfirmSelector = '#aj_content > div > div > div > section > form > div > button';

    // 检测成功页面
    const pageText = await page.evaluate(() => document.body.innerText);
    if (pageText.includes('Gift Sent!')) {
      console.log('🎁 检测到成功页面，尝试点击“Send another gift”返回表单...');
      const sendAnotherSelector = '#aj_content > main > section.tm-main-intro-buttons > a';
      await waitAndClick(page, sendAnotherSelector, 10000, 3);
      await page.waitForSelector(usernameSelector, { timeout: 10000 });
      await sleep(3000);
    }

    // 输入用户名
    console.log(`✍️ 准备输入用户名: ${username}`);
    await sleep(5000);
    await waitAndType(page, usernameSelector, username, 15000, 3);
    console.log(`👤 已输入用户名: ${username}`);
    await sleep(3500);

    // 选择月份
    await waitAndClick(page, durationSelector, 5000, 3);
    console.log(`📅 已选择 ${months} 个月`);
    console.log('⏳ 等待按钮准备就绪...');
    await sleep(4500);

    // 点击第一个确认按钮
    await waitAndClick(page, firstConfirmSelector, 5000, 3);
    console.log('✅ 已点击第一个确认按钮');
    await sleep(4500);

    // 等待支付弹窗出现
    try {
      await page.waitForSelector(popupConditionSelector, { timeout: 15000 });
    } catch (err) {
      console.log('⚠️ 支付弹窗未出现，尝试重新点击第一个确认按钮...');
      await waitAndClick(page, firstConfirmSelector, 5000, 2);
      await page.waitForSelector(popupConditionSelector, { timeout: 15000 });
    }
    console.log('💬 支付弹窗已加载');

    // 点击最终支付按钮并监听 API
    await waitAndClick(page, finalConfirmSelector, 5000, 3);
    console.log('💰 点击最终支付按钮...');

    // 监听响应
    let paymentInfo = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const responsePromise = page.waitForResponse(r => r.url().includes('/api?') && r.url().includes('hash='), { timeout: 30000 });
        await sleep(2000);
        const response = await responsePromise;
        const json = await response.json();
        if (json.transaction?.messages) {
          paymentInfo = json.transaction.messages[0];
          break;
        } else {
          console.log(`⚠️ 第 ${attempt} 次响应未找到交易信息，返回:`, json);
          if (attempt === 3) throw new Error('多次尝试后仍未获取交易信息');
        }
      } catch (err) {
        console.log(`⚠️ 第 ${attempt} 次监听响应失败: ${err.message}`);
        if (attempt === 3) throw err;
        await sleep(5000);
      }
    }

    console.log('✅ 捕获到支付信息:', paymentInfo);
    return paymentInfo;
  } finally {
    await page.close();
  }
}

/**
 * 购买会员（外部调用函数）
 * @param {string} username 目标用户名 (@xxx)
 * @param {number} months 时长 (3/6/12)
 * @param {Object} config 配置对象 { mnemonic, apiKey, browser }
 * @returns {Promise<{success: boolean, txHash?: string, error?: string, paymentInfo?: object}>}
 */
async function purchasePremium(username, months, config) {
  const { mnemonic, apiKey, browser } = config;
  try {
    const paymentInfo = await getPremiumPaymentInfo(username, months, browser);
    const txHash = await sendTonTransaction(
      paymentInfo.address,
      paymentInfo.amount,
      paymentInfo.payload,
      username,
      mnemonic,
      apiKey
    );
    return { success: true, txHash, paymentInfo };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

module.exports = { purchasePremium };