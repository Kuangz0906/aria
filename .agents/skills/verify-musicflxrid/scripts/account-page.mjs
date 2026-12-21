import { mkdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { chromium } from 'playwright';
import {
  HEALTH_URL,
  READY_TIMEOUT_MS,
  WEB_URL,
  startDev,
  waitForHttp,
} from '../../../../tests/e2e/lib/run-dev.mjs';

const CHANNELS = ['chrome', 'msedge'];
const CONNECTED_TEXT = '本地服务已连接';
const skillDir = fileURLToPath(new URL('..', import.meta.url));
const artifactsDir = join(skillDir, 'artifacts');

async function launchBrowser() {
  let lastError;
  for (const channel of CHANNELS) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`no browser channel: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

async function run() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-account-page-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir, MFR_DEV_FAKE_LOGIN: '1' } });
  const result = {
    ok: false,
    brandAbsent: false,
    pageShown: false,
    steps: 0,
    bindOpened: false,
    escapeKeptPage: false,
    pageClosed: false,
    focusRestored: false,
    successAutoClosed: false,
    drawerOpened: false,
    consoleErrors: [],
    evidence: 'artifacts/account-page.png',
    evidenceExists: false,
  };
  let browser;
  let page;

  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    const [webReady, healthReady] = await Promise.all([
      waitForHttp(WEB_URL, { deadline, child: dev.child }),
      waitForHttp(HEALTH_URL, { deadline, child: dev.child }),
    ]);
    if (webReady === null || healthReady === null) throw new Error('dev server did not become ready');

    browser = await launchBrowser();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const url = message.location()?.url ?? '';
      if (url.endsWith('/favicon.ico') || url.includes('fake.invalid')) return;
      result.consoleErrors.push(`${message.text()} ${url}`);
    });
    page.on('pageerror', (error) => result.consoleErrors.push(error.message));
    await page.goto(WEB_URL, { waitUntil: 'commit' });
    await page.waitForFunction(
      (expected) => globalThis.document.querySelector('#server-status')?.textContent?.trim() === expected,
      CONNECTED_TEXT,
      { timeout: 15_000, polling: 50 },
    );

    result.brandAbsent = (await page.getByText('MusicFlxRid', { exact: true }).count()) === 0;
    await page.locator('button.account-entry').click();
    await page.locator('.account-page').waitFor({ state: 'visible', timeout: 5000 });
    result.pageShown =
      (await page.locator('.account-page').getByText('账号与登录', { exact: true }).isVisible()) &&
      (await page.locator('.bind-modal').count()) === 0;
    result.steps = await page.locator('.account-steps li').count();
    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: join(artifactsDir, 'account-page.png') });

    await page.locator('button.account-login-qq').click();
    await page.locator('.bind-modal').waitFor({ state: 'visible', timeout: 5000 });
    result.bindOpened = true;
    await page.keyboard.press('Escape');
    await page.locator('.bind-modal').waitFor({ state: 'detached', timeout: 5000 });
    result.escapeKeptPage = await page.locator('.account-page').isVisible();
    await page.locator('button[aria-label="关闭账号界面"]').click();
    await page.locator('.account-page').waitFor({ state: 'detached', timeout: 5000 });
    result.pageClosed = true;
    result.focusRestored = await page.evaluate(
      () => globalThis.document.activeElement?.classList.contains('account-entry') ?? false,
    );

    await page.locator('button.account-entry').click();
    await page.locator('button.account-login-qq').click();
    await page.locator('button.bind-platform', { hasText: 'QQ 音乐' }).click();
    await page.waitForFunction(
      () => {
        const img = globalThis.document.querySelector('img[data-qr="visible"]');
        return img instanceof globalThis.HTMLImageElement && img.complete && img.naturalWidth > 0;
      },
      null,
      { timeout: 15_000, polling: 20 },
    );
    await page.locator('.bind-modal').waitFor({ state: 'detached', timeout: 20_000 });
    result.successAutoClosed = (await page.locator('.account-page').count()) === 0;
    await page.locator('.playlist-drawer').waitFor({ state: 'visible', timeout: 10_000 });
    result.drawerOpened = true;
    result.evidenceExists = true;
    result.ok =
      result.brandAbsent &&
      result.pageShown &&
      result.steps === 4 &&
      result.bindOpened &&
      result.escapeKeptPage &&
      result.pageClosed &&
      result.focusRestored &&
      result.successAutoClosed &&
      result.drawerOpened &&
      result.consoleErrors.length === 0 &&
      result.evidenceExists;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    if (page !== undefined) {
      result.debug = await page
        .evaluate(() => ({
          modal: globalThis.document.querySelector('.bind-modal')?.textContent?.trim() ?? null,
          page: globalThis.document.querySelector('.account-page')?.textContent?.trim().slice(0, 200) ?? null,
        }))
        .catch(() => null);
    }
    result.ok = false;
  } finally {
    if (browser !== undefined) await browser.close().catch(() => {});
    dev.stop();
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
  process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1));
}

void run();
