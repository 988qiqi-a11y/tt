const { sleep } = require('./utils');

async function waitAndClick(page, selector, timeout = 5000, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      await page.waitForSelector(selector, { timeout, visible: true });
      await page.click(selector);
      return;
    } catch (err) {
      console.log(`⏳ 第 ${i+1} 次尝试点击 ${selector} 失败 (${err.message})，重试...`);
      if (i === retries - 1) throw err;
      await sleep(4000); // 重试间隔 4 秒
    }
  }
}

async function waitAndType(page, selector, text, timeout = 5000, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      await page.waitForSelector(selector, { timeout });
      await page.focus(selector);
      await page.evaluate(sel => document.querySelector(sel).value = '', selector);
      await page.type(selector, text);
      return;
    } catch (err) {
      console.log(`⏳ 第 ${i+1} 次尝试输入 ${selector} 失败 (${err.message})，重试...`);
      if (i === retries - 1) throw err;
      await sleep(4000); // 重试间隔 4 秒
    }
  }
}

module.exports = { waitAndClick, waitAndType };