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
const IMPORT_TIMEOUT_MS = 180_000;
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
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-playlist-real-'));
  const qrPath = join(dataDir, 'playlist-real-qr.png');
  const repoDataDir = join(repoRoot, 'data');
  const repoDataBefore = await listFiles(repoDataDir);
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    totalPlaylists: null,
    created: null,
    collected: null,
    defaultChecked: null,
    selectedCount: null,
    progressValue: null,
    totalText: null,
    libraryTracks: null,
    importMs: null,
    repoDataUnchanged: false,
    evidence: 'artifacts/playlist-real.png',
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
    await qqButton.click();
    await page.waitForFunction(
      () => {
        const img = globalThis.document.querySelector('img[data-qr="visible"]');
        return img instanceof globalThis.HTMLImageElement && img.complete && img.naturalWidth > 0;
      },
      null,
      { timeout: 30_000, polling: 20 },
    );
    const src = await page.locator('img[data-qr="visible"]').getAttribute('src');
    if (src === null || !src.startsWith(QR_DATA_PREFIX)) {
      throw new Error('QR image is not a PNG data url');
    }
    await writeFile(qrPath, Buffer.from(src.slice(QR_DATA_PREFIX.length), 'base64'));
    process.stderr.write(`请用手机 QQ 扫描二维码: ${qrPath}\n`);
    openWithOsViewer(qrPath);

    await page.locator('.bind-modal').waitFor({ state: 'detached', timeout: SCAN_TIMEOUT_MS });
    await page.locator('.playlist-drawer').waitFor({ state: 'visible', timeout: 15_000 });
    const checkboxes = page.locator('input[type="checkbox"][data-playlist-id]');
    await checkboxes.first().waitFor({ state: 'visible', timeout: 30_000 });

    result.totalPlaylists = await checkboxes.count();
    result.created = await page
      .locator('[data-playlist-section="created"] input[type="checkbox"][data-playlist-id]')
      .count();
    result.collected = await page
      .locator('[data-playlist-section="collected"] input[type="checkbox"][data-playlist-id]')
      .count();
    result.defaultChecked = await page.evaluate(() =>
      [...globalThis.document.querySelectorAll('input[type="checkbox"][data-playlist-id]:checked')].map(
        (element) => element.getAttribute('data-playlist-id'),
      ),
    );
    if (result.defaultChecked.length === 0) {
      await checkboxes.first().check();
    }
    result.selectedCount = await page.locator('input[type="checkbox"][data-playlist-id]:checked').count();

    const startedAt = Date.now();
    await page.locator('button.confirm-import').click();
    const total = page.locator('[data-total]');
    await total.waitFor({ state: 'visible', timeout: IMPORT_TIMEOUT_MS });
    result.importMs = Date.now() - startedAt;
    result.totalText = (await total.textContent())?.trim() ?? null;
    result.progressValue = await page.locator('[role="progressbar"]').getAttribute('aria-valuenow');

    const libraryPath = join(dataDir, 'library', 'library.json');
    if (existsSync(libraryPath)) {
      const parsed = JSON.parse(await readFile(libraryPath, 'utf8'));
      result.libraryTracks = Array.isArray(parsed.tracks) ? parsed.tracks.length : null;
    }

    await page.screenshot({ path: join(repoRoot, '.agents/skills/verify-musicflxrid/artifacts/playlist-real.png') });
    const repoDataAfter = await listFiles(repoDataDir);
    result.repoDataUnchanged = JSON.stringify(repoDataBefore) === JSON.stringify(repoDataAfter);

    const expectedTotal = `曲库共 ${result.libraryTracks} 首`;
    result.ok =
      result.totalPlaylists > 0 &&
      result.selectedCount >= 1 &&
      result.progressValue === '100' &&
      result.libraryTracks !== null &&
      result.libraryTracks > 0 &&
      result.totalText === expectedTotal &&
      result.repoDataUnchanged === true;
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
