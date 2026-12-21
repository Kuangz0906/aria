import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { chromium } from 'playwright';
import {
  HEALTH_URL,
  READY_TIMEOUT_MS,
  WEB_URL,
  repoRoot,
  startDev,
  waitForHttp,
} from '../../../../tests/e2e/lib/run-dev.mjs';

const CHANNELS = ['chrome', 'msedge'];
const STATUS_TIMEOUT_MS = 15_000;
const CONNECTED_TEXT = '本地服务已连接';
const SCAN_TIMEOUT_MS = 180_000;
const QR_DATA_PREFIX = 'data:image/png;base64,';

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

function openWithOsViewer(path) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', path], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
    return;
  }
  const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawn(command, [path], { stdio: 'ignore', detached: true }).unref();
}

async function listFiles(dir) {
  try {
    const entries = await readdir(dir, { withFileTypes: true, recursive: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath ?? dir, entry.name).slice(dir.length))
      .sort();
  } catch {
    return [];
  }
}

async function run() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-qr-real-'));
  const qrPath = join(dataDir, 'qr-real.png');
  const repoDataDir = join(repoRoot, 'data');
  const repoDataBefore = await listFiles(repoDataDir);
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    qrShowMs: null,
    loginSuccessMs: null,
    nicknameShown: false,
    avatarShown: false,
    vipShown: false,
    modalClosed: false,
    accountPersisted: false,
    vaultBinary: false,
    repoDataUnchanged: false,
    evidence: 'artifacts/qr-real-success.png',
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

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const openedAt = Date.now();
    await page.goto(WEB_URL, { waitUntil: 'commit' });
    await page.waitForFunction(
      (expected) => globalThis.document.querySelector('#server-status')?.textContent?.trim() === expected,
      CONNECTED_TEXT,
      { timeout: STATUS_TIMEOUT_MS, polling: 50 },
    );

    await page.locator('button.account-entry').click();
    await page.locator('button.account-login-qq').click();
    const qqButton = page.locator('button.bind-platform', { hasText: 'QQ 音乐' });
    await qqButton.waitFor({ state: 'visible', timeout: 5000 });
    const clickedAt = Date.now();
    await qqButton.click();
    await page.waitForFunction(
      () => {
        const img = globalThis.document.querySelector('img[data-qr="visible"]');
        return img instanceof globalThis.HTMLImageElement && img.complete && img.naturalWidth > 0;
      },
      null,
      { timeout: 30_000, polling: 20 },
    );
    result.qrShowMs = Date.now() - clickedAt;

    const src = await page.locator('img[data-qr="visible"]').getAttribute('src');
    if (src === null || !src.startsWith(QR_DATA_PREFIX)) {
      throw new Error('QR image is not a PNG data url');
    }
    await writeFile(qrPath, Buffer.from(src.slice(QR_DATA_PREFIX.length), 'base64'));
    process.stderr.write(`请用手机 QQ 扫描二维码: ${qrPath}\n`);
    openWithOsViewer(qrPath);

    await page.locator('.bind-modal').waitFor({ state: 'detached', timeout: SCAN_TIMEOUT_MS });
    result.loginSuccessMs = Date.now() - openedAt;
    result.modalClosed = true;

    const entry = page.locator('button.account-entry');
    await page.waitForFunction(
      () => {
        const el = globalThis.document.querySelector('button.account-entry');
        return el !== null && el.querySelector('.account-entry__nickname') !== null;
      },
      null,
      { timeout: 5000, polling: 50 },
    );
    const entryText = (await entry.textContent()) ?? '';
    result.nicknameShown = (await entry.locator('.account-entry__nickname').textContent())?.trim().length > 0;
    result.avatarShown = (await entry.locator('img.account-entry__avatar').count()) === 1;
    result.vipShown = entryText.includes('会员') || entryText.includes('普通');

    await page.screenshot({ path: join(repoRoot, '.agents/skills/verify-musicflxrid/artifacts/qr-real-success.png') });

    const accounts = await page.evaluate(async () => {
      const res = await globalThis.fetch('/api/accounts');
      return { status: res.status, body: await res.json() };
    });
    result.accountPersisted =
      accounts.status === 200 &&
      Array.isArray(accounts.body.accounts) &&
      accounts.body.accounts.some((account) => account.provider === 'qq');
    const vaultBin = join(dataDir, 'vault', 'vault.bin');
    if (existsSync(vaultBin)) {
      const bytes = await readFile(vaultBin);
      result.vaultBinary = bytes.length > 33 && bytes.subarray(0, 4).toString('ascii') === 'MFRV';
    }

    const repoDataAfter = await listFiles(repoDataDir);
    result.repoDataUnchanged = JSON.stringify(repoDataBefore) === JSON.stringify(repoDataAfter);

    result.ok =
      result.qrShowMs <= 2000 &&
      result.modalClosed &&
      result.nicknameShown &&
      result.avatarShown &&
      result.vipShown &&
      result.accountPersisted &&
      result.vaultBinary &&
      result.repoDataUnchanged;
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
