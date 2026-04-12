process.on('unhandledRejection', (reason, promise) => {
  console.error('未捕获的 rejection:', reason);
});

require('dotenv').config();
console.log('正在启动机器人...');

const bot = require('./bot');
const { sequelize } = require('./database');
const logger = require('./utils/logger');
const { initScanner, stopScanner } = require('./core/scanner/sharedScanner');
const { startPaymentMonitor, stopPaymentMonitor } = require('./core/monitor/paymentMonitor');
const { startPackageCron } = require('./scripts/packageCron'); // 套餐定时任务
const { setBot, dailyTask } = require('./scripts/dailyPackageTask'); // 新增每日任务

// ========== 浏览器自动启动模块 ==========
const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');

// 浏览器用户数据目录（保存登录状态）
const USER_DATA_DIR = path.join(__dirname, 'edge-profile');
let browser = null; // 局部引用，便于函数内操作

// ========== 管理员通知 ==========
const ADMIN_ID = process.env.ADMIN_TELEGRAM_ID;
async function notifyAdmin(text) {
  if (ADMIN_ID) {
    try {
      await bot.telegram.sendMessage(ADMIN_ID, text);
    } catch (err) {
      console.error('发送管理员通知失败:', err);
    }
  }
}

/**
 * 初始化浏览器：自动启动 Edge 并复用用户数据
 */
async function initBrowser() {
  // 如果已有连接，先关闭
  if (browser) {
    try {
      await browser.close();
    } catch (e) {
      logger.warn('关闭旧浏览器连接时出错:', e.message);
    }
    browser = null;
    global.browser = null; // 同步清除全局
  }

  // 查找 Edge 可执行文件路径
  let edgePath = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  if (!fs.existsSync(edgePath)) {
    edgePath = 'C:\\Program Files\\Microsoft Edge\\Application\\msedge.exe';
    if (!fs.existsSync(edgePath)) {
      const errorMsg = '未找到 Edge 浏览器，请检查安装路径';
      logger.error(errorMsg);
      await notifyAdmin(errorMsg);
      throw new Error(errorMsg);
    }
  }

  try {
    const launchedBrowser = await puppeteer.launch({
      executablePath: edgePath,
      headless: false,                     // 显示窗口，便于首次手动操作
      defaultViewport: null,               // 使用窗口默认大小
      userDataDir: USER_DATA_DIR,          // 保存用户数据（Cookie、LocalStorage等）
      args: [
        '--remote-debugging-port=0',       // 自动分配调试端口
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-features=TranslateUI',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-sync',
        '--disable-default-apps',
      ],
    });

    browser = launchedBrowser;
    global.browser = launchedBrowser;      // 挂载到全局，供 bot 模块使用

    logger.info(`✅ 已自动启动 Edge 浏览器，用户数据目录: ${USER_DATA_DIR}`);
    logger.info('首次使用请手动登录 Fragment 并连接 TON 钱包，后续将自动保存状态。');
    await notifyAdmin('🤖 机器人已自动启动 Edge 浏览器，请手动登录 Fragment 并连接钱包（仅首次）。');
  } catch (err) {
    logger.error('❌ 启动 Edge 浏览器失败:', err.message);
    await notifyAdmin(`❌ 启动 Edge 浏览器失败: ${err.message}`);
    throw err;
  }
}

// ========== 数据库连接 & 启动服务 ==========
sequelize.authenticate()
  .then(async () => {
    logger.info('数据库连接成功');

    // 同步模型到数据库（创建/更新表）
    await sequelize.sync({ alter: true });
    logger.info('数据库模型同步完成');

    // 设置每日任务的 bot 实例
    setBot(bot);

    // 启动浏览器（等待完成）
    try {
      await initBrowser();
    } catch (err) {
      logger.error('浏览器启动失败，机器人将无法使用自动化功能');
      // 继续启动其他服务，但购买功能可能不可用
    }

    // 启动扫描器和支付监控
    initScanner(bot);
    startPaymentMonitor(bot);

    // 启动套餐定时任务（每30分钟检查消耗，每天00:05扣费）
    startPackageCron(bot);
    logger.info('笔数套餐定时任务已启动');

    // 每天 00:30 执行每日任务
    const scheduleDailyTask = () => {
      const now = new Date();
      const nextRun = new Date(now);
      nextRun.setHours(0, 30, 0, 0);
      if (now > nextRun) nextRun.setDate(nextRun.getDate() + 1);
      const delay = nextRun - now;
      setTimeout(() => {
        dailyTask();
        setInterval(dailyTask, 24 * 60 * 60 * 1000);
      }, delay);
    };
    scheduleDailyTask();
    logger.info('每日任务已调度（每天 00:30）');

    logger.info('TRX 能量租赁机器人已启动');
  })
  .catch(err => {
    logger.error('数据库连接失败:', err);
  });

// ========== 进程退出清理 ==========
process.on('SIGINT', async () => {
  logger.info('收到 SIGINT，正在清理资源...');
  if (global.browser) {
    await global.browser.close().catch(e => logger.warn('关闭浏览器出错:', e.message));
    global.browser = null;
  }
  if (browser) browser = null;
  stopScanner();
  stopPaymentMonitor();
  process.exit();
});

process.on('SIGTERM', async () => {
  logger.info('收到 SIGTERM，正在清理资源...');
  if (global.browser) {
    await global.browser.close().catch(e => logger.warn('关闭浏览器出错:', e.message));
    global.browser = null;
  }
  if (browser) browser = null;
  stopScanner();
  stopPaymentMonitor();
  process.exit();
});