import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
const STATUS_TIMEOUT_MS = 15_000;
const CONNECTED_TEXT = '本地服务已连接';
const CREDENTIAL_NOTE = '登录凭证仅保存在你的本机';
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZcAAAAASUVORK5CYII=';
const TEST_ACCOUNT = {
  id: 'qq:10001',
  provider: 'qq',
  nickname: '测试昵称',
  avatarUrl: TINY_PNG,
  vip: true,
  status: 'ok',
  boundAt: 1766220000000,
};

async function launchBrowser() {
  let lastError;
  for (const channel of CHANNELS) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(
    `no Playwright browser channel launched: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

async function snapshotDir(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  const parts = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const parent = entry.parentPath ?? dir;
    const full = join(parent, entry.name);
    const bytes = await readFile(full);
    const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    parts.push(`${full.slice(dir.length)}:${bytes.length}:${digest}`);
  }
  parts.sort();
  return parts.join('|');
}

async function run() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-qr-states-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    expiredShown: false,
    refreshRescan: false,
    scannedOverlayShown: false,
    successAutoClosed: false,
    topbarNickname: false,
    topbarPlatformIcon: false,
    topbarAccessibleName: false,
    focusInModal: false,
    networkFailedShown: false,
    retryShown: false,
    escapeClosed: false,
    focusRestored: false,
    countdownExpired: false,
    dataUnchanged: false,
    evidence: 'artifacts/qr-states-success.png',
  };
  let browser;

  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    const [webReady, healthReady] = await Promise.all([
      waitForHttp(WEB_URL, { deadline, child: dev.child }),
      waitForHttp(HEALTH_URL, { deadline, child: dev.child }),
    ]);
    if (webReady === null || healthReady === null) {
      throw new Error('dev server did not become ready');
    }

    const before = await snapshotDir(dataDir);

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    let mode = 'expired';
    let counter = 0;
    let expiredOnce = false;
    const polls = new Map();

    await page.route('**/api/login/qr**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'POST' && url.pathname === '/api/login/qr') {
        counter += 1;
        const key = `test-qr-${counter}`;
        const ttlMs = mode === 'countdown' ? 2500 : 120_000;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            provider: 'qq',
            key,
            qrImage: TINY_PNG,
            expiresAt: Date.now() + ttlMs,
          }),
        });
        return;
      }
      if (request.method() === 'GET' && url.pathname.startsWith('/api/login/qr/')) {
        const key = decodeURIComponent(url.pathname.slice('/api/login/qr/'.length));
        const count = (polls.get(key) ?? 0) + 1;
        polls.set(key, count);
        if (mode === 'network') {
          await route.abort('failed');
          return;
        }
        if (mode === 'expired' && !expiredOnce) {
          expiredOnce = true;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ status: 'expired' }),
          });
          return;
        }
        if (mode === 'expired') {
          const status = count === 1 ? 'scanned' : 'confirmed';
          const body = status === 'confirmed' ? { status, account: TEST_ACCOUNT } : { status };
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(body),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ status: 'waiting' }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto(WEB_URL, { waitUntil: 'commit' });
    await page.waitForFunction(
      (expected) => globalThis.document.querySelector('#server-status')?.textContent?.trim() === expected,
      CONNECTED_TEXT,
      { timeout: STATUS_TIMEOUT_MS, polling: 50 },
    );

    await page.locator('button.account-entry').click();
    await page.locator('button.account-login-qq').click();
    await page.locator('.bind-modal').getByText(CREDENTIAL_NOTE, { exact: true }).waitFor({ state: 'visible' });
    result.focusInModal = await page.evaluate(() => {
      const dialog = globalThis.document.querySelector('.bind-modal');
      return dialog !== null && dialog.contains(globalThis.document.activeElement);
    });

    await page.locator('button.bind-platform', { hasText: 'QQ 音乐' }).click();
    await page.getByText('二维码已过期').waitFor({ state: 'visible', timeout: 8000 });
    result.expiredShown = await page.getByRole('button', { name: '刷新二维码' }).isVisible();

    await page.getByRole('button', { name: '刷新二维码' }).click();
    await page.waitForFunction(
      () => {
        const img = globalThis.document.querySelector('img[data-qr="visible"]');
        return img instanceof globalThis.HTMLImageElement && img.complete && img.naturalWidth > 0;
      },
      null,
      { timeout: 5000, polling: 20 },
    );
    result.refreshRescan = true;

    await page.getByText('已扫码，请在手机上确认').waitFor({ state: 'visible', timeout: 5000 });
    result.scannedOverlayShown = true;

    await page.locator('.bind-modal').waitFor({ state: 'detached', timeout: 8000 });
    result.successAutoClosed = true;
    const entry = page.locator('button.account-entry');
    result.topbarNickname = (await entry.textContent())?.includes(TEST_ACCOUNT.nickname) ?? false;
    result.topbarPlatformIcon = (await entry.locator('svg.platform-badge').count()) === 1;
    const accessibleName = (await entry.getAttribute('aria-label')) ?? '';
    result.topbarAccessibleName =
      accessibleName.includes(TEST_ACCOUNT.nickname) && accessibleName.includes('会员');
    result.evidence = 'artifacts/qr-states-success.png';
    await page.screenshot({ path: join(process.cwd(), '.agents/skills/verify-musicflxrid/artifacts/qr-states-success.png') });
    await page.locator('button[aria-label="关闭歌单面板"]').click();
    await page.locator('.playlist-drawer').waitFor({ state: 'detached', timeout: 5000 });

    mode = 'network';
    await entry.click();
    await page.locator('button.account-login-qq').click();
    await page.locator('button.bind-platform', { hasText: '重新绑定' }).click();
    await page.getByText('登录失败').waitFor({ state: 'visible', timeout: 8000 });
    result.networkFailedShown = await page.getByText('网络异常，请检查网络后重试').isVisible();
    result.retryShown = await page.getByRole('button', { name: '重试' }).isVisible();

    await page.getByRole('button', { name: '重试' }).click();
    await page.waitForFunction(
      () => {
        const img = globalThis.document.querySelector('img[data-qr="visible"]');
        return img instanceof globalThis.HTMLImageElement && img.complete && img.naturalWidth > 0;
      },
      null,
      { timeout: 5000, polling: 20 },
    );
    await page.keyboard.press('Escape');
    await page.locator('.bind-modal').waitFor({ state: 'detached', timeout: 5000 });
    result.escapeClosed = true;
    await page.locator('button[aria-label="关闭账号界面"]').click();
    await page.locator('.account-page').waitFor({ state: 'detached', timeout: 5000 });
    result.focusRestored = await page.evaluate(
      () => globalThis.document.activeElement?.classList.contains('account-entry') ?? false,
    );

    mode = 'countdown';
    await entry.click();
    await page.locator('button.account-login-qq').click();
    await page.locator('button.bind-platform', { hasText: '重新绑定' }).click();
    await page.getByText('二维码已过期').waitFor({ state: 'visible', timeout: 8000 });
    result.countdownExpired = await page.getByRole('button', { name: '刷新二维码' }).isVisible();
    await page.locator('button[aria-label="关闭"]').click();
    await page.locator('.bind-modal').waitFor({ state: 'detached', timeout: 5000 });
    await page.locator('button[aria-label="关闭账号界面"]').click();
    await page.locator('.account-page').waitFor({ state: 'detached', timeout: 5000 });

    const after = await snapshotDir(dataDir);
    result.dataUnchanged = before === after;

    result.ok =
      result.expiredShown &&
      result.refreshRescan &&
      result.scannedOverlayShown &&
      result.successAutoClosed &&
      result.topbarNickname &&
      result.topbarPlatformIcon &&
      result.topbarAccessibleName &&
      result.focusInModal &&
      result.networkFailedShown &&
      result.retryShown &&
      result.escapeClosed &&
      result.focusRestored &&
      result.countdownExpired &&
      result.dataUnchanged;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    if (browser !== undefined) {
      await browser.close().catch(() => {});
    }
    dev.stop();
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }

  return result;
}

const result = await run();
process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1));
