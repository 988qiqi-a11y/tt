const { sleep } = require('./utils');
const { waitAndClick, waitAndType } = require('./pageUtils');
const { sendTonTransaction } = require('./utils');

/**
 * 获取星星支付信息（内部函数）
 */
async function getStarsPaymentInfo(username, starsAmount, browser) {
  const page = await browser.newPage();
  try {
    console.log('🌐 正在加载 Stars 购买页面...');
    await page.goto('https://fragment.com/stars/buy', { waitUntil: 'networkidle2' });
    await sleep(8000); // 页面完全加载延时

    // 选择器
    const usernameSelector = '#aj_content > main > form > div:nth-child(2) > div.icon-before.icon-search.tm-field.tm-search-field.js-stars-search-field > input';
    const starsInputSelector = '#aj_content > main > form > div:nth-child(3) > div.icon-before.icon-stars.form-control-wrap.tm-coin-field.js-stars-quantity-field > input';
    const firstConfirmButtonSelector = '#aj_content > main > div > button';
    const popupAmountSelector = '#aj_content > div > div > div > section > div > div > div.preview-sender-text > span';
    const popupStarsSelector = '#aj_content > div > div > div > section > div > div > div.preview-gift-text';
    const finalConfirmButtonSelector = '#aj_content > div > div > div > section > form > div > button';

    // ========== 检测成功页面 ==========
    const pageText = await page.evaluate(() => document.body.innerText);
    console.log(`📄 页面文本前200字符: ${pageText.substring(0, 200)}`);

    // 处理星星购买成功页面（标题 "Stars Acquired!"）
    if (pageText.includes('Stars Acquired!')) {
      console.log('🎁 检测到星星购买成功页面，尝试点击“Buy More Stars”返回表单...');
      const buyMoreStarsSelector = '#aj_content > main > section.tm-main-intro-buttons > a';
      await page.waitForSelector(buyMoreStarsSelector, { timeout: 10000 });
      await sleep(2000);
      await waitAndClick(page, buyMoreStarsSelector, 10000, 3);
      console.log('✅ 已点击“Buy More Stars”按钮，等待页面刷新...');
      await sleep(5000);
      await page.waitForSelector(usernameSelector, { timeout: 10000 });
      console.log('✅ 已返回购买表单，继续操作');
    } else if (pageText.includes('Gift Sent!')) {
      console.log('🎁 检测到会员成功页面，尝试点击“Send another gift”返回表单...');
      const sendAnotherSelector = '#aj_content > main > section.tm-main-intro-buttons > a';
      await waitAndClick(page, sendAnotherSelector, 10000, 3);
      await page.waitForSelector(usernameSelector, { timeout: 10000 });
      await sleep(3000);
    }

    // ========== 开始购买流程 ==========
    await sleep(5000);
    await waitAndType(page, usernameSelector, username, 15000, 3);
    console.log(`👤 已输入用户名: ${username}`);
    await sleep(3500);

    await waitAndType(page, starsInputSelector, String(starsAmount), 5000, 3);
    console.log(`⭐ 已输入星星数量: ${starsAmount}`);
    await sleep(3500);

    await waitAndClick(page, firstConfirmButtonSelector, 5000, 3);
    console.log('✅ 已点击第一个确认按钮');
    await sleep(4500);

    // 等待支付弹窗出现
    try {
      await page.waitForSelector(popupAmountSelector, { timeout: 15000 });
      await page.waitForSelector(popupStarsSelector, { timeout: 15000 });
    } catch (err) {
      console.log('⚠️ 支付弹窗未出现，尝试重新点击第一个确认按钮...');
      await waitAndClick(page, firstConfirmButtonSelector, 5000, 2);
      await page.waitForSelector(popupAmountSelector, { timeout: 15000 });
      await page.waitForSelector(popupStarsSelector, { timeout: 15000 });
    }
    console.log('💬 支付弹窗已加载');

    await waitAndClick(page, finalConfirmButtonSelector, 5000, 3);
    console.log('💰 点击最终支付按钮...');

    // 监听响应，重试3次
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
 * 购买星星（外部调用函数）
 * @param {string} username 目标用户名
 * @param {number} stars 星星数量
 * @param {Object} config 配置对象 { mnemonic, apiKey, browser }
 * @returns {Promise<{success: boolean, txHash?: string, error?: string, paymentInfo?: object}>}
 */
async function purchaseStars(username, stars, config) {
  const { mnemonic, apiKey, browser } = config;
  try {
    const paymentInfo = await getStarsPaymentInfo(username, stars, browser);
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

module.exports = { purchaseStars };