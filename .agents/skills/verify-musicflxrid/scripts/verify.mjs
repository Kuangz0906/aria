import { existsSync, mkdirSync } from 'node:fs';
import { copyFile, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import {
  HEALTH_URL,
  READY_TIMEOUT_MS,
  WEB_URL,
  startDev,
  waitForHttp,
} from '../../../../tests/e2e/lib/run-dev.mjs';

const CONNECTED_TEXT = '本地服务已连接';
const STATUS_TIMEOUT_MS = 15_000;
const CHANNELS = ['chrome', 'msedge'];
const skillDir = fileURLToPath(new URL('..', import.meta.url));
const artifactsDir = join(skillDir, 'artifacts');
const screenshotPath = join(artifactsDir, 'boot.png');
const qrScreenshotPath = join(artifactsDir, 'qr-show.png');
const QR_SHOW_LIMIT_MS = 2000;
const CREDENTIAL_NOTE = '登录凭证仅保存在你的本机';
const usage =
  'node .agents/skills/verify-musicflxrid/scripts/verify.mjs boot | app --scenario qr-show | app --scenario playlist | app --scenario importing';
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZcAAAAASUVORK5CYII=';
const IMPORT_FPS_LIMIT = 55;
const playlistScreenshotPath = join(artifactsDir, 'playlist-import.png');
const importingScreenshotPath = join(artifactsDir, 'importing.png');

async function snapshotDir(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  const parts = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const parent = entry.parentPath ?? dir;
    const full = join(parent, entry.name);
    const info = await stat(full);
    parts.push(`${full.slice(dir.length)}:${info.size}:${info.mtimeMs}`);
  }
  parts.sort();
  return parts.join('|');
}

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

async function runBoot() {
  const dev = startDev();
  const result = {
    ok: false,
    scenario: 'boot',
    status: null,
    interactiveMs: null,
    health: null,
    evidence: 'artifacts/boot.png',
    evidenceExists: false,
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
    const page = await browser.newPage();
    await page.goto(WEB_URL, { waitUntil: 'commit' });
    await page.waitForFunction(
      (expected) => {
        const el = globalThis.document.querySelector('#server-status');
        if (el === null || el.textContent?.trim() !== expected) return false;
        globalThis.__interactiveMs = globalThis.performance.now();
        return true;
      },
      CONNECTED_TEXT,
      { timeout: STATUS_TIMEOUT_MS, polling: 50 },
    );
    result.status = CONNECTED_TEXT;
    result.interactiveMs = Math.round(await page.evaluate(() => globalThis.__interactiveMs));

    const health = await page.evaluate(async () => {
      const res = await globalThis.fetch('/api/health');
      return { statusCode: res.status, body: await res.json() };
    });
    result.health = health;

    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: screenshotPath });

    const body = health.body;
    result.ok =
      health.statusCode === 200 &&
      typeof body === 'object' &&
      body !== null &&
      body.status === 'ok' &&
      body.service === 'musicflxrid' &&
      result.interactiveMs > 0;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    if (browser !== undefined) {
      await browser.close().catch(() => {});
    }
    dev.stop();
  }

  result.evidenceExists = existsSync(screenshotPath);
  result.ok = result.ok && result.evidenceExists;
  return result;
}

async function runQrShow() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-qr-show-'));
  const stageDir = await mkdtemp(join(tmpdir(), 'mfr-qr-show-stage-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    scenario: 'qr-show',
    qrShowMs: null,
    limitMs: QR_SHOW_LIMIT_MS,
    credentialNoteVisible: false,
    countdownVisible: false,
    neteaseDisabled: false,
    modalClosed: false,
    dataUnchangedAfterCancel: false,
    vaultBinAbsent: false,
    evidence: 'artifacts/qr-show.png',
    evidenceExists: false,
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
    const beforeData = await snapshotDir(dataDir);
    const qqButton = page.locator('button.bind-platform', { hasText: 'QQ 音乐' });
    await qqButton.waitFor({ state: 'visible', timeout: 5000 });
    const netease = page.locator('button.bind-platform', { hasText: '网易云音乐' });
    result.neteaseDisabled = await netease.isDisabled();

    const startedAt = Date.now();
    await qqButton.click();
    await page.waitForFunction(
      () => {
        const img = globalThis.document.querySelector('img[data-qr="visible"]');
        return img instanceof globalThis.HTMLImageElement && img.complete && img.naturalWidth > 0;
      },
      null,
      { timeout: 30_000, polling: 20 },
    );
    result.qrShowMs = Date.now() - startedAt;

    result.credentialNoteVisible = await page
      .locator('.bind-modal')
      .getByText(CREDENTIAL_NOTE, { exact: true })
      .isVisible();
    result.countdownVisible = await page.locator('[data-countdown]').isVisible();

    await page.evaluate(() => {
      const img = globalThis.document.querySelector('img[data-qr="visible"]');
      if (img instanceof globalThis.HTMLImageElement) img.style.filter = 'blur(14px)';
      const box = img?.closest('.bind-qr');
      if (box instanceof globalThis.HTMLElement) {
        const mask = globalThis.document.createElement('div');
        mask.textContent = '二维码已脱敏';
        mask.style.cssText =
          'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#111827;color:#e5e7eb;font-size:14px;border-radius:12px;';
        box.appendChild(mask);
      }
    });
    const stagedScreenshot = join(stageDir, 'qr-show.png');
    await page.screenshot({ path: stagedScreenshot });

    await page.locator('button[aria-label="关闭"]').click();
    await page.locator('.bind-modal').waitFor({ state: 'detached', timeout: 5000 });
    result.modalClosed = true;

    const afterData = await snapshotDir(dataDir);
    result.dataUnchangedAfterCancel = beforeData === afterData;
    result.vaultBinAbsent = !existsSync(join(dataDir, 'vault', 'vault.bin'));

    result.ok =
      result.qrShowMs <= QR_SHOW_LIMIT_MS &&
      result.credentialNoteVisible &&
      result.countdownVisible &&
      result.neteaseDisabled &&
      result.modalClosed &&
      result.dataUnchangedAfterCancel &&
      result.vaultBinAbsent;
    if (result.ok) {
      mkdirSync(artifactsDir, { recursive: true });
      await copyFile(stagedScreenshot, qrScreenshotPath);
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    if (browser !== undefined) {
      await browser.close().catch(() => {});
    }
    dev.stop();
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
    await rm(stageDir, { recursive: true, force: true }).catch(() => {});
  }

  result.evidenceExists = existsSync(qrScreenshotPath);
  result.ok = result.ok && result.evidenceExists;
  return result;
}

async function openDev({ probe = false } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-playlist-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir, MFR_DEV_FAKE_LOGIN: '1' } });
  const deadline = Date.now() + READY_TIMEOUT_MS;
  const [webReady, healthReady] = await Promise.all([
    waitForHttp(WEB_URL, { deadline, child: dev.child }),
    waitForHttp(HEALTH_URL, { deadline, child: dev.child }),
  ]);
  if (webReady === null || healthReady === null) {
    dev.stop();
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
    throw new Error('dev server did not become ready');
  }
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(probe ? `${WEB_URL}?probe=1` : WEB_URL, { waitUntil: 'commit' });
  await page.waitForFunction(
    (expected) => globalThis.document.querySelector('#server-status')?.textContent?.trim() === expected,
    CONNECTED_TEXT,
    { timeout: STATUS_TIMEOUT_MS, polling: 50 },
  );
  return { dataDir, dev, browser, page };
}

async function loginWithFakeQr(page) {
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
    { timeout: 5000, polling: 20 },
  );
  await page.locator('.bind-modal').waitFor({ state: 'detached', timeout: 20_000 });
  await page.locator('.playlist-drawer').waitFor({ state: 'visible', timeout: 10_000 });
}

async function runPlaylist() {
  const result = {
    ok: false,
    scenario: 'playlist',
    createdRows: 0,
    collectedEmpty: false,
    defaultChecked: 0,
    confirmDisabledInitially: false,
    importedTracks: 0,
    progressValue: null,
    totalText: null,
    libraryFileTracks: null,
    drawerClosed: false,
    reopenedRows: 0,
    reopenedTotal: null,
    evidence: 'artifacts/playlist-import.png',
    evidenceExists: false,
  };
  let session = null;
  try {
    session = await openDev();
    const { page, dataDir } = session;
    await loginWithFakeQr(page);
    const checkboxes = page.locator('input[type="checkbox"][data-playlist-id]');
    await checkboxes.first().waitFor({ state: 'visible', timeout: 10_000 });
    result.createdRows = await page.locator('[data-playlist-section="created"] input[type="checkbox"][data-playlist-id]').count();
    result.collectedEmpty = await page.locator('[data-playlist-section="collected"]').getByText('暂无歌单').isVisible();
    result.defaultChecked = await page.locator('input[type="checkbox"][data-playlist-id]:checked').count();
    const confirm = page.locator('button.confirm-import');
    result.confirmDisabledInitially = await confirm.isDisabled();

    await page.locator('input[type="checkbox"][data-playlist-id="qq:pl-commute"]').check();
    await page.waitForFunction(
      () => {
        const button = globalThis.document.querySelector('button.confirm-import');
        return button instanceof globalThis.HTMLButtonElement && !button.disabled;
      },
      null,
      { timeout: 3000, polling: 20 },
    );
    await confirm.click();
    const total = page.locator('[data-total]');
    await total.waitFor({ state: 'visible', timeout: 15_000 });
    result.totalText = (await total.textContent())?.trim() ?? null;
    result.progressValue = await page.locator('.import-progress__bar').getAttribute('aria-valuenow');

    const libraryPath = join(dataDir, 'library', 'library.json');
    if (existsSync(libraryPath)) {
      const parsed = JSON.parse(await readFileUtf8(libraryPath));
      result.libraryFileTracks = Array.isArray(parsed.tracks) ? parsed.tracks.length : null;
    }
    result.importedTracks = result.libraryFileTracks ?? 0;

    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: playlistScreenshotPath });

    await page.locator('button[aria-label="关闭歌单面板"]').click();
    await page.locator('.playlist-drawer').waitFor({ state: 'detached', timeout: 5000 });
    result.drawerClosed = true;

    const entry = page.locator('button.playlist-entry');
    await entry.waitFor({ state: 'visible', timeout: 5000 });
    await entry.click();
    await page.locator('.playlist-drawer').waitFor({ state: 'visible', timeout: 5000 });
    await checkboxes.first().waitFor({ state: 'visible', timeout: 10_000 });
    result.reopenedRows = await checkboxes.count();
    result.reopenedTotal = (await page.locator('[data-total]').textContent())?.trim() ?? null;

    result.ok =
      result.reopenedRows === 2 &&
      result.reopenedTotal === '曲库共 3 首' &&
      result.createdRows === 2 &&
      result.collectedEmpty === true &&
      result.defaultChecked === 0 &&
      result.confirmDisabledInitially === true &&
      result.importedTracks === 3 &&
      result.progressValue === '100' &&
      result.totalText === '曲库共 3 首' &&
      result.drawerClosed === true;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    if (session !== null) {
      await session.browser.close().catch(() => {});
      session.dev.stop();
      await rm(session.dataDir, { recursive: true, force: true }).catch(() => {});
    }
  }
  result.evidenceExists = existsSync(playlistScreenshotPath);
  result.ok = result.ok && result.evidenceExists;
  return result;
}

async function readFileUtf8(path) {
  const { readFile } = await import('node:fs/promises');
  return readFile(path, 'utf8');
}

function buildStubPlaylists() {
  const playlists = [];
  for (let index = 0; index < 20; index += 1) {
    playlists.push({
      id: `qq:pl-created-${index}`,
      provider: 'qq',
      accountId: 'qq:10001',
      remoteId: `created:1:${100 + index}`,
      name: index === 0 ? '我喜欢的音乐' : `创建歌单 ${index}`,
      coverUrl: TINY_PNG,
      trackCount: 10 + index,
      enabled: true,
    });
  }
  for (let index = 0; index < 10; index += 1) {
    playlists.push({
      id: `qq:pl-collected-${index}`,
      provider: 'qq',
      accountId: 'qq:10001',
      remoteId: `collected:${200 + index}`,
      name: `收藏歌单 ${index}`,
      coverUrl: TINY_PNG,
      trackCount: 5 + index,
      enabled: true,
    });
  }
  return playlists;
}

async function runImporting() {
  const result = {
    ok: false,
    scenario: 'importing',
    fps: null,
    limitFps: IMPORT_FPS_LIMIT,
    frames: null,
    importElapsedMs: null,
    playlistCount: null,
    defaultChecked: [],
    progressValue: null,
    totalText: null,
    evidence: 'artifacts/importing.png',
    evidenceExists: false,
  };
  let session = null;
  try {
    session = await openDev({ probe: true });
    const { page } = session;
    const totalPlaylists = 9;
    let polls = 0;
    const tracks = Array.from({ length: 42 }, (_, index) => ({
      id: `qq:t-${index}`,
      provider: 'qq',
      remoteId: `t-${index}`,
      name: `测试歌曲 ${index + 1}`,
      artists: ['测试歌手'],
      album: '测试专辑',
      coverUrl: TINY_PNG,
      durationMs: 180000,
      playable: true,
      playlistIds: ['qq:pl-created-0'],
      order: index,
      playlistOrders: { 'qq:pl-created-0': index },
    }));
    await page.route('**/api/library**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'GET' && url.pathname === '/api/library') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ playlists: [], tracks, updatedAt: 1 }),
        });
        return;
      }
      if (request.method() === 'POST' && url.pathname === '/api/library/import') {
        polls = 0;
        await route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({ jobId: 'job-fps' }),
        });
        return;
      }
      if (request.method() === 'GET' && url.pathname === '/api/library/import/job-fps') {
        polls += 1;
        const done = Math.min(polls, totalPlaylists);
        const finished = done >= totalPlaylists;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            jobId: 'job-fps',
            status: finished ? 'done' : 'running',
            totalPlaylists,
            donePlaylists: done,
            importedTracks: done * 5,
            errors: [],
            startedAt: Date.now() - 1000,
            finishedAt: finished ? Date.now() : null,
          }),
        });
        return;
      }
      await route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"notFound"}' });
    });
    await page.route('**/api/playlists', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ playlists: buildStubPlaylists() }),
      });
    });

    await loginWithFakeQr(page);
    const checkboxes = page.locator('input[type="checkbox"][data-playlist-id]');
    await checkboxes.first().waitFor({ state: 'visible', timeout: 10_000 });
    result.playlistCount = await checkboxes.count();
    result.defaultChecked = await page.evaluate(() =>
      [...globalThis.document.querySelectorAll('input[type="checkbox"][data-playlist-id]:checked')].map(
        (element) => element.getAttribute('data-playlist-id'),
      ),
    );

    const startedAt = Date.now();
    await page.locator('button.confirm-import').click();
    const total = page.locator('[data-total]');
    await total.waitFor({ state: 'visible', timeout: 20_000 });
    result.importElapsedMs = Date.now() - startedAt;
    result.totalText = (await total.textContent())?.trim() ?? null;
    result.progressValue = await page.locator('.import-progress__bar').getAttribute('aria-valuenow');
    const report = await page.evaluate(() => globalThis.__probe?.report() ?? null);
    if (report === null) {
      throw new Error('window.__probe is missing');
    }
    result.frames = report.frames;
    result.fps = report.frames.fps;

    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: importingScreenshotPath });

    result.ok =
      result.playlistCount === 30 &&
      result.defaultChecked.length === 1 &&
      result.defaultChecked[0] === 'qq:pl-created-0' &&
      result.progressValue === '100' &&
      result.totalText === '曲库共 42 首' &&
      result.importElapsedMs >= 4000 &&
      typeof result.fps === 'number' &&
      result.fps >= IMPORT_FPS_LIMIT &&
      report.frames.count > 0;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    if (session !== null) {
      await session.browser.close().catch(() => {});
      session.dev.stop();
      await rm(session.dataDir, { recursive: true, force: true }).catch(() => {});
    }
  }
  result.evidenceExists = existsSync(importingScreenshotPath);
  result.ok = result.ok && result.evidenceExists;
  return result;
}

async function main() {
  const [scenario, ...rest] = process.argv.slice(2);
  const named = scenario === 'app' && rest.includes('--scenario') ? rest[rest.indexOf('--scenario') + 1] : null;
  const runners = {
    boot: runBoot,
    'qr-show': runQrShow,
    playlist: runPlaylist,
    importing: runImporting,
  };
  const runner = scenario === 'boot' ? runners.boot : named === null ? undefined : runners[named];
  if (runner === undefined) {
    const failure = {
      ok: false,
      scenario: scenario ?? null,
      error: `unknown scenario; usage: ${usage}`,
    };
    process.stdout.write(`${JSON.stringify(failure)}\n`, () => process.exit(1));
    return;
  }
  const result = await runner();
  process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1));
}

await main();
