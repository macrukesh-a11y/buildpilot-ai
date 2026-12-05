/* BuildPilot AI — Playwright UI test pass (desktop + mobile).
 * Run: NODE_PATH=/opt/playwright/node_modules node ui-tests/run.js
 * Captures console errors, page errors, HTTP >=400 on /api, and screenshots.
 */
const path = require('path');
const fs = require('fs');
const { chromium, devices } = require('playwright');

const BASE = process.env.BP_BASE || 'http://127.0.0.1:3000';
const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const errors = [];
let currentLabel = 'init';

function track(label) { currentLabel = label; }

function attach(page) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push({ label: currentLabel, kind: 'console', text: msg.text().slice(0, 300) });
  });
  page.on('pageerror', (err) => errors.push({ label: currentLabel, kind: 'pageerror', text: String(err).slice(0, 300) }));
  page.on('response', (res) => {
    const u = res.url();
    if (u.includes('/api/') && res.status() >= 400 && !(res.status() === 401 && u.includes('/auth/me'))) {
      errors.push({ label: currentLabel, kind: 'http', text: `${res.status()} ${u.replace(BASE, '')}` });
    }
  });
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}

async function login(page, email, pass) {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  await page.fill('input[placeholder="you@company.com"]', email);
  await page.fill('input[placeholder="••••••••"]', pass);
  await Promise.all([
    page.waitForURL('**/dashboard', { timeout: 15000 }),
    page.click('button[type="submit"]'),
  ]);
  await page.waitForTimeout(600);
}

async function gotoSection(page, href, expectText) {
  await page.goto(`${BASE}${href}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);
  if (expectText) {
    const body = await page.textContent('main, .main, body');
    if (!body || !body.includes(expectText)) {
      throw new Error(`Expected text "${expectText}" not found on ${href}`);
    }
  }
}

async function runDesktop() {
  const browser = await chromium.launch({ headless: true, executablePath: '/home/user/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome', args: ['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  attach(page);

  // --- login flow ---
  track('login');
  await login(page, 'admin@buildpilot.ai', 'Admin123!');
  await shot(page, 'desktop-dashboard');
  const dashText = await page.textContent('body');
  for (const t of ['Dashboard', 'Fraser']) {
    if (!dashText.includes(t)) throw new Error(`Dashboard missing "${t}"`);
  }

  // --- all 12 sections ---
  const sections = [
    ['/dashboard', 'Dashboard', 'desktop-01-dashboard'],
    ['/projects', 'Projects', 'desktop-02-projects'],
    ['/building', 'Building View', 'desktop-03-building'],
    ['/progress', 'Progress', 'desktop-04-progress'],
    ['/tasks', 'Tasks', 'desktop-05-tasks'],
    ['/workforce', 'Workforce', 'desktop-06-workforce'],
    ['/inventory', 'Inventory', 'desktop-07-inventory'],
    ['/financials', 'Quotations', 'desktop-08-financials'],
    ['/quality', 'Quality', 'desktop-09-quality'],
    ['/reports', 'Reports', 'desktop-10-reports'],
    ['/ai', 'AI Assistant', 'desktop-11-ai'],
    ['/settings', 'Settings', 'desktop-12-settings'],
  ];
  for (const [href, label, shotName] of sections) {
    track(`section:${label}`);
    await gotoSection(page, href, label.split(' ')[0]);
    await shot(page, shotName);
  }

  // --- project detail ---
  track('project-detail');
  await page.goto(`${BASE}/projects`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  await page.click('text=Fraser Place');
  await page.waitForURL('**/projects/**', { timeout: 8000 });
  await page.waitForTimeout(900);
  await shot(page, 'desktop-13-project-detail');

  // --- building 2D interactions ---
  track('building-2d');
  await page.goto(`${BASE}/building`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  const roomBtns = await page.$$('button:has(i[style*="border-radius"])');
  if (roomBtns.length > 0) {
    await roomBtns[0].click();
    await page.waitForTimeout(400);
    const details = await page.textContent('body');
    if (!details.includes('Work sections')) throw new Error('Room details panel did not open');
  } else {
    throw new Error('No room tiles found in 2D plan');
  }
  await shot(page, 'desktop-14-building-2d');

  // --- building 3D ---
  track('building-3d');
  await page.click('button:has-text("3D View")');
  await page.waitForTimeout(3500); // three.js dynamic import + scene
  const canvas = await page.$('canvas');
  if (!canvas) throw new Error('3D canvas did not mount');
  await shot(page, 'desktop-15-building-3d');

  // --- daily progress: form validation ---
  track('progress-validation');
  await page.goto(`${BASE}/progress`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);
  const addBtn = await page.$('button:has-text("Record progress"), button:has-text("Add entry"), button:has-text("New entry"), button:has-text("Record")');
  if (addBtn) {
    await addBtn.click();
    await page.waitForTimeout(400);
    const submit = await page.$('.modal button.btn.primary');
    if (submit) {
      await submit.click();
      await page.waitForTimeout(400);
      const modalText = await page.textContent('.modal');
      if (!/required/i.test(modalText)) throw new Error('Form validation errors not shown on empty submit');
    }
    // close modal
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  await shot(page, 'desktop-16-progress-validation');

  // --- AI assistant conversation ---
  track('ai-chat');
  await page.goto(`${BASE}/ai`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500); // let history settle
  const before = await page.locator('.msg.assistant').count();
  await page.fill('input[maxlength="2000"]', 'Show today’s summary');
  await page.click('button[type="submit"]');
  await page.waitForFunction((n) => {
    const msgs = Array.from(document.querySelectorAll('.msg.assistant'));
    if (msgs.length <= n) return false;
    const last = msgs[msgs.length - 1];
    const t = last.textContent || '';
    return t.length > 100 && !last.querySelector('.thinking');
  }, before, { timeout: 20000 });
  const aiText = (await page.locator('.msg.assistant').last().textContent()) || '';
  if (aiText.length < 40) throw new Error('AI reply too short / empty');
  await shot(page, 'desktop-17-ai-chat');

  // --- notifications bell ---
  track('notifications');
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(600);
  const bell = await page.$('.notif-btn, [aria-label^="Alerts"]');
  if (!bell) throw new Error('Notification bell not found');
  await bell.click();
  await page.waitForTimeout(600);
  await shot(page, 'desktop-18-notifications');

  // --- settings: profile save ---
  track('settings-profile');
  await page.goto(`${BASE}/settings`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);
  const saveBtn = await page.$('button:has-text("Save profile")');
  if (!saveBtn) throw new Error('Save profile button not found');
  await saveBtn.click();
  await page.waitForTimeout(900);
  const toastText = await page.textContent('.toasts').catch(() => '');
  if (!/updated/i.test(toastText || '')) throw new Error(`Profile save toast missing (got: "${toastText}")`);
  await shot(page, 'desktop-19-settings-save');

  await ctx.close();
  return browser;
}

async function runMobile() {
  const browser = await chromium.launch({ headless: true, executablePath: '/home/user/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome', args: ['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage'] });
  const iphone = devices['iPhone 13'];
  const ctx = await browser.newContext({ ...iphone });
  const page = await ctx.newPage();
  attach(page);

  track('mobile-login');
  await login(page, 'pm@buildpilot.ai', 'PM123!');
  await shot(page, 'mobile-dashboard');

  // hamburger drawer
  track('mobile-drawer');
  await page.click('.hamburger');
  await page.waitForTimeout(500);
  const drawerOpen = await page.$('aside.sidebar.open');
  if (!drawerOpen) throw new Error('Mobile drawer did not open');
  await shot(page, 'mobile-drawer');
  await page.click('.sidebar-backdrop', { position: { x: 370, y: 300 } });
  await page.waitForTimeout(300);

  const mobileSections = [
    ['/projects', 'Projects', 'mobile-projects'],
    ['/building', 'Building', 'mobile-building'],
    ['/financials', 'Quotations', 'mobile-financials'],
    ['/reports', 'Reports', 'mobile-reports'],
    ['/ai', 'AI', 'mobile-ai'],
  ];
  for (const [href, label, shotName] of mobileSections) {
    track(`mobile:${label}`);
    await gotoSection(page, href, label.split(' ')[0]);
    await shot(page, shotName);
  }

  await ctx.close();
  return browser;
}

async function runWorker() {
  const browser = await chromium.launch({ headless: true, executablePath: '/home/user/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome', args: ['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  attach(page);
  track('worker-role');
  await login(page, 'worker@buildpilot.ai', 'Worker123!');
  const text = await page.textContent('body');
  if (!/worker|My Tasks|Today/i.test(text)) throw new Error('Worker dashboard variant not shown');
  // restricted nav: worker should NOT see Inventory / Financials links
  const inv = await page.$('a[href="/inventory"]');
  const fin = await page.$('a[href="/financials"]');
  if (inv || fin) throw new Error('Worker sees restricted nav items');
  // direct URL access must be blocked
  await page.goto(`${BASE}/inventory`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(600);
  const blocked = await page.textContent('body');
  if (!/restricted|permission/i.test(blocked)) throw new Error('Worker not blocked from /inventory');
  await shot(page, 'desktop-20-worker-blocked');
  await ctx.close();
  return browser;
}

(async () => {
  const started = Date.now();
  let fatal = null;
  try {
    const b1 = await runDesktop();
    await b1.close();
    const b2 = await runMobile();
    await b2.close();
    const b3 = await runWorker();
    await b3.close();
  } catch (e) {
    fatal = String(e && e.stack || e);
  }

  const byLabel = {};
  for (const e of errors) {
    byLabel[e.label] = byLabel[e.label] || { consoleErrors: [], pageErrors: [], httpErrors: [] };
    if (e.kind === 'console') byLabel[e.label].consoleErrors.push(e.text);
    else if (e.kind === 'pageerror') byLabel[e.label].pageErrors.push(e.text);
    else byLabel[e.label].httpErrors.push(e.text);
  }
  const summary = Object.entries(byLabel).map(([label, v]) => ({ label, ...v }));
  const totals = {
    console: errors.filter((e) => e.kind === 'console').length,
    page: errors.filter((e) => e.kind === 'pageerror').length,
    http: errors.filter((e) => e.kind === 'http').length,
  };

  const out = { fatal, durationMs: Date.now() - started, totals, results: summary };
  fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ fatal, totals, durationMs: out.durationMs }, null, 2));
  if (fatal) process.exitCode = 1;
  if (totals.console + totals.page + totals.http > 0) process.exitCode = 2;
})();
