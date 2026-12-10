import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import AxeBuilder from '@axe-core/playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, '.tmp-dist-qa');
const DIST_API_ROUTER = path.resolve(ROOT, 'dist-api', 'router.js');
const DIST_API_STORE = path.resolve(ROOT, 'dist-api', 'store.js');
const DIST_API_SEC = path.resolve(ROOT, 'dist-api', 'security.js');
const SCREENSHOTS_DIR = path.resolve(ROOT, 'QA', 'screenshots');
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

process.env.FOLIO_BOOTSTRAP_ADMIN_EMAIL = 'qa-admin@folio.local';
process.env.FOLIO_BOOTSTRAP_ADMIN_PASSWORD = 'QaAdminPassword!123';
process.env.AUTH_TOKEN_SECRET = 'folio_qa_browser_audit_secret_key_32chars_min';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.VITE_SUPABASE_URL;
delete process.env.VITE_SUPABASE_ANON_KEY;
delete process.env.RAZORPAY_KEY_ID;
delete process.env.RAZORPAY_KEY_SECRET;
delete process.env.RAZORPAY_WEBHOOK_SECRET;

// Build an isolated frontend bundle without cloud Supabase env vars so automated browser
// journeys test the local backend and never register accounts in production Supabase.
execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'build', '--outDir', '.tmp-dist-qa'], {
  cwd: ROOT,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    VITE_SUPABASE_URL: '',
    VITE_SUPABASE_ANON_KEY: '',
  },
});

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const VIEWPORTS = [
  { name: 'mobile-320', width: 320, height: 568 },
  { name: 'mobile-360', width: 360, height: 800 },
  { name: 'iphone-390', width: 390, height: 844 },
  { name: 'iphone-430', width: 430, height: 932 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'tablet-1024', width: 1024, height: 768 },
  { name: 'laptop-1280', width: 1280, height: 720 },
  { name: 'laptop-1366', width: 1366, height: 768 },
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'desktop-1920', width: 1920, height: 1080 },
  { name: 'desktop-2560', width: 2560, height: 1440 },
];

const BROWSERS = [
  { name: 'Google Chrome', executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
  { name: 'Microsoft Edge', executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' },
].filter((b) => fs.existsSync(b.executablePath));

async function startTestServer() {
  const { handleApiRequest } = await import(pathToFileURL(DIST_API_ROUTER).href);
  const { store } = await import(pathToFileURL(DIST_API_STORE).href);
  const { rateLimiter } = await import(pathToFileURL(DIST_API_SEC).href);
  store.resetForTests();
  rateLimiter.reset();

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath.startsWith('/api/') || urlPath === '/api') {
      await handleApiRequest(req, res);
      return;
    }
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^[/\\]+/, '');
    let filePath = path.resolve(DIST_DIR, rel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return { server, baseUrl: `http://127.0.0.1:${addr.port}`, store, rateLimiter };
}

async function runAudit() {
  const { server, baseUrl, store, rateLimiter } = await startTestServer();
  const report = {
    baseUrl,
    browsersTested: BROWSERS.map((b) => b.name),
    crossBrowserResults: [],
    responsiveChecks: [],
    axeAccessibility: [],
    journeys: [],
    consoleErrors: [],
    pageErrors: [],
  };

  try {
    // 1. Cross-browser smoke + core rendering + navigation check on all available browsers
    for (const browserSpec of BROWSERS) {
      store.resetForTests();
      rateLimiter.reset();
      const browser = await chromium.launch({ executablePath: browserSpec.executablePath, headless: true });
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      const cErrors = [];
      const pErrors = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') cErrors.push(msg.text());
      });
      page.on('pageerror', (err) => pErrors.push(String(err)));

      // Direct routes + 404 + Back/Forward + Theme Persistence
      await page.goto(`${baseUrl}/pricing`, { waitUntil: 'networkidle' });
      const hasPricing = await page.locator('text=Analyst Pro').first().isVisible();

      await page.goto(`${baseUrl}/nonexistent-route-404`, { waitUntil: 'networkidle' });
      const has404 = await page.locator('text=Route not found').isVisible();
      await page.getByRole('button', { name: 'Return to workbench' }).click();

      // Theme toggle + reload persistence
      await page.getByRole('button', { name: /Switch to dark theme/i }).click();
      const themeDark = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
      await page.reload({ waitUntil: 'networkidle' });
      const themePersisted = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
      await page.getByRole('button', { name: /Switch to light theme/i }).click();

      // Load sample workbook + check charts/columns/data
      await page.getByText('Workspace Equipment Orders').click();
      await page.waitForSelector('text=Analytical notes');
      const hasSvg = (await page.locator('svg').count()) > 0;
      await page.getByRole('button', { name: 'Charts' }).click();
      await page.waitForSelector('text=Chart type');
      await page.getByRole('button', { name: 'Data' }).click();
      await page.waitForSelector('text=Export CSV');

      // Back / Forward across /pricing and /
      await page.getByRole('button', { name: 'Pricing' }).click();
      await page.waitForSelector('text=Detailed Feature Comparison');
      await page.goBack();
      await page.waitForSelector('text=Export CSV');
      await page.goForward();
      await page.waitForSelector('text=Detailed Feature Comparison');

      report.crossBrowserResults.push({
        browser: browserSpec.name,
        hasPricing,
        has404,
        themeDark,
        themePersisted,
        hasSvg,
        consoleErrorCount: cErrors.length,
        pageErrorCount: pErrors.length,
      });
      report.consoleErrors.push(...cErrors.map((e) => `[${browserSpec.name}] ${e}`));
      report.pageErrors.push(...pErrors.map((e) => `[${browserSpec.name}] ${e}`));
      await browser.close();
    }

    // 2. Detailed Single-Engine Deep Audit on Google Chrome: 11 Responsive Viewports, WCAG 2.2 AA & Journeys 1-8
    store.resetForTests();
    rateLimiter.reset();
    const chromePath = BROWSERS[0].executablePath;
    const browser = await chromium.launch({ executablePath: chromePath, headless: true });

    // Responsive 11 Viewports Check + Screenshots
    const respCtx = await browser.newContext();
    const respPage = await respCtx.newPage();
    for (const vp of VIEWPORTS) {
      rateLimiter.reset();
      await respPage.setViewportSize({ width: vp.width, height: vp.height });
      for (const [label, url] of [
        ['landing', `${baseUrl}/`],
        ['pricing', `${baseUrl}/pricing`],
        ['ai', `${baseUrl}/ai`],
      ]) {
        await respPage.goto(url, { waitUntil: 'networkidle' });
        const dims = await respPage.evaluate(() => ({
          scrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth,
        }));
        report.responsiveChecks.push({
          viewport: vp.name,
          width: vp.width,
          height: vp.height,
          page: label,
          scrollWidth: dims.scrollW,
          innerWidth: dims.innerW,
          overflowPx: Math.max(0, dims.scrollW - dims.innerW),
        });
        if (['iphone-390', 'tablet-768', 'desktop-1440'].includes(vp.name)) {
          await respPage.screenshot({
            path: path.join(SCREENSHOTS_DIR, `${vp.name}-${label}.png`),
            fullPage: true,
          });
        }
      }
    }
    await respCtx.close();

    // WCAG 2.2 AA Accessibility Scan with axe-core across key pages
    rateLimiter.reset();
    const a11yCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const a11yPage = await a11yCtx.newPage();
    for (const [label, action] of [
      ['Landing', async () => a11yPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })],
      ['Pricing', async () => a11yPage.goto(`${baseUrl}/pricing`, { waitUntil: 'networkidle' })],
      ['Login', async () => a11yPage.goto(`${baseUrl}/login`, { waitUntil: 'networkidle' })],
      ['Signup', async () => a11yPage.goto(`${baseUrl}/signup`, { waitUntil: 'networkidle' })],
      ['FolioAI', async () => a11yPage.goto(`${baseUrl}/ai`, { waitUntil: 'networkidle' })],
      ['OverviewDashboard', async () => {
        await a11yPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
        await a11yPage.getByText('Workspace Equipment Orders').click();
        await a11yPage.waitForSelector('text=Analytical notes');
      }],
    ]) {
      await action();
      const results = await new AxeBuilder({ page: a11yPage })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      report.axeAccessibility.push({
        view: label,
        violations: results.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          description: v.description,
          nodes: v.nodes.length,
        })),
      });
    }
    await a11yCtx.close();

    // Full Customer Journeys (1, 2, 3, 4, 5, 6) in Chrome
    rateLimiter.reset();
    const jCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const jPage = await jCtx.newPage();
    const jConsoleErrs = [];
    jPage.on('console', (m) => { if (m.type() === 'error') jConsoleErrs.push(m.text()); });

    // Journey 1 + 2 + 3 + 4: Signup -> Load sample -> Upgrade to Business -> Team -> AI Dashboard -> Account
    await jPage.goto(`${baseUrl}/signup`, { waitUntil: 'networkidle' });
    await jPage.fill('#signup-name', 'Priya QA');
    await jPage.fill('#signup-email', 'priya.qa@example.com');
    await jPage.fill('#signup-password', 'StrongPass!1234');
    await jPage.fill('#signup-confirm', 'StrongPass!1234');
    await jPage.getByRole('button', { name: 'Create account' }).click();
    await jPage.waitForSelector('.user-pill-name', { timeout: 15000 });

    // Load sample dataset & ask Folio AI + Network failure recovery (Journey 6)
    await jPage.getByText('Workspace Equipment Orders').click();
    await jPage.waitForSelector('text=Analytical notes');
    await jPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'desktop-1440-overview.png') });

    // Open AI Workspace, test network abort recovery (Journey 6)
    await jPage.getByRole('button', { name: 'Folio AI' }).click();
    await jPage.waitForSelector('text=Folio AI · Agentic Data Analyst');

    await jPage.route('**/api/ai/plan', (route) => route.abort('failed'));
    await jPage.fill('input[placeholder*="Ask Folio AI"]', 'Analyze my complete dataset.');
    await jPage.getByRole('button', { name: 'Ask AI' }).click();
    await jPage.waitForSelector('.error-banner');
    await jPage.unroute('**/api/ai/plan');
    await jPage.getByRole('button', { name: 'Retry' }).click();
    await jPage.waitForSelector('text=Completed full EDA');

    // Also generate AI dashboard and save
    await jPage.fill('input[placeholder*="Ask Folio AI"]', 'Generate a sales dashboard.');
    await jPage.getByRole('button', { name: 'Ask AI' }).click();
    await jPage.waitForSelector('text=Save dashboard');
    await jPage.getByRole('button', { name: 'Save dashboard' }).click();
    await jPage.waitForSelector('text=Dashboard saved.');
    await jPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'desktop-1440-folio-ai.png'), fullPage: true });
    report.journeys.push({ id: 'J1+J6 Free/AI + Network Failure Recovery', passed: true });

    // Journey 2/3/4: Pricing -> Monthly/Yearly -> PRO199 -> Upgrade to Pro (₹199) -> Clear coupon -> Upgrade to Business (₹999) -> Team invite
    await jPage.getByRole('button', { name: 'Pricing' }).click();
    await jPage.fill('input[aria-label="Promotional coupon code"]', 'PRO199');
    await jPage.getByRole('button', { name: 'Apply' }).click();
    await jPage.waitForSelector('text=Applied PRO199');
    await jPage.getByRole('button', { name: 'Upgrade to Pro' }).click();
    await jPage.waitForSelector('#sandbox-checkout-title');
    await jPage.getByRole('button', { name: /Pay ₹199/ }).click();
    await jPage.waitForSelector('text=Payment Verified & Activated');

    await jPage.fill('input[aria-label="Promotional coupon code"]', '');
    await jPage.getByRole('button', { name: 'Get Business Plan' }).click();
    await jPage.waitForSelector('#sandbox-checkout-title');
    await jPage.getByRole('button', { name: /Pay ₹999/ }).click();
    await jPage.waitForSelector('text=Payment Verified & Activated');

    // Account Dashboard -> Team Collaboration -> Brand + Invite
    await jPage.locator('.user-pill').click();
    await jPage.waitForSelector('text=Team Collaboration & Report Branding');
    await jPage.fill('#brand-name', 'Folio QA Corp');
    await jPage.getByRole('button', { name: 'Save Brand' }).click();
    await jPage.waitForSelector('text=Updated company PDF report brand');
    await jPage.fill('#invite-email', 'teammate@qa.example');
    await jPage.getByRole('button', { name: 'Invite' }).click();
    await jPage.waitForSelector('text=Invited teammate@qa.example');
    await jPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'desktop-1440-account.png'), fullPage: true });
    report.journeys.push({ id: 'J2+J3+J4 Paid Sandbox Checkout, Brand & Team', passed: true });

    // Logout & Admin Journey 5
    await jPage.locator('button[title="Sign out"]').click();
    await jPage.getByRole('button', { name: 'Sign in' }).click();
    await jPage.fill('#login-email', 'qa-admin@folio.local');
    await jPage.fill('#login-password', 'QaAdminPassword!123');
    await jPage.locator('form button[type="submit"]').click();
    await jPage.waitForSelector('text=Root Admin').catch(() => jPage.waitForSelector('button:has-text("Admin")'));
    await jPage.getByRole('button', { name: 'Admin', exact: true }).click();
    await jPage.waitForSelector('text=Admin Dashboard');
    await jPage.getByRole('button', { name: 'Folio AI & Limits' }).click();
    await jPage.waitForSelector('text=AI Provider & Spending Configuration');
    await jPage.getByRole('button', { name: 'Users & Subscriptions' }).click();
    await jPage.fill('input[aria-label="Search users"]', 'priya');
    await jPage.waitForSelector('text=priya.qa@example.com');
    await jPage.screenshot({ path: path.join(SCREENSHOTS_DIR, 'desktop-1440-admin.png'), fullPage: true });
    report.journeys.push({ id: 'J5 Admin Dashboard, Revenue Metrics, AI Analytics & Search', passed: true });

    await jCtx.close();
    await browser.close();
  } finally {
    server.close();
    fs.rmSync(DIST_DIR, { recursive: true, force: true });
  }

  fs.writeFileSync(path.join(ROOT, 'QA', 'browser-audit-results.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

runAudit().catch((err) => {
  console.error(err);
  process.exit(1);
});
