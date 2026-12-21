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
  'node .agents/skills/verify-musicflxrid/scripts/verify.mjs boot | app --scenario qr-show | app --scenario playlist | app --scenario importing | app --scenario click-to-sound';
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZcAAAAASUVORK5CYII=';
const IMPORT_FPS_LIMIT = 55;
const playlistScreenshotPath = join(artifactsDir, 'playlist-import.png');
const importingScreenshotPath = join(artifactsDir, 'importing.png');
const clickToSoundScreenshotPath = join(artifactsDir, 'click-to-sound.png');
const clickToSoundUnplayablePath = join(artifactsDir, 'click-to-sound-unplayable.png');
const CLICK_TO_SOUND_LIMIT_MS = 2000;
const CLICK_TO_SOUND_UNPLAYABLE_INDEX = 2;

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

function buildToneWavDataUrl(frequency, seconds = 1.5, sampleRate = 16000) {
  const samples = Math.floor(seconds * sampleRate);
  const dataBytes = samples * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);
  for (let index = 0; index < samples; index += 1) {
    const sample = Math.round(Math.sin((2 * Math.PI * frequency * index) / sampleRate) * 0.3 * 32767);
    buffer.writeInt16LE(sample, 44 + index * 2);
  }
  return `data:audio/wav;base64,${buffer.toString('base64')}`;
}

const STUB_TRACK_COLORS = [
  '#ff6a00',
  '#ff2d55',
  '#ff2d95',
  '#ffcc00',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#14b8a6',
  '#f97316',
  '#ef4444',
];

function buildStubCoverDataUrl(color) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="${color}"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function buildStubTracks() {
  return Array.from({ length: 12 }, (_, index) => ({
    id: `qq:stub-${index}`,
    provider: 'qq',
    remoteId: `stub-${index}`,
    name: `点播测试 ${index + 1}`,
    artists: ['验证歌手'],
    album: '验证专辑',
    coverUrl: buildStubCoverDataUrl(STUB_TRACK_COLORS[index]),
    durationMs: 180_000,
    playable: index !== CLICK_TO_SOUND_UNPLAYABLE_INDEX,
    playlistIds: ['qq:pl-stub'],
    order: index,
    playlistOrders: { 'qq:pl-stub': index },
  }));
}

function isClickNoise(text, url) {
  if (url.endsWith('/favicon.ico')) return true;
  if (text.includes('fake.invalid') || url.includes('fake.invalid')) return true;
  if (url.includes('/api/cover') && text.includes('502')) return true;
  return false;
}

async function runClickToSound() {
  const result = {
    ok: false,
    scenario: 'click-to-sound',
    realStream: null,
    realCacheHit: false,
    realUnplayable: null,
    realNotFound: null,
    clickedCards: [],
    distinctClicked: 0,
    p95Ms: null,
    maxMs: null,
    limitMs: CLICK_TO_SOUND_LIMIT_MS,
    playableChroma: null,
    unplayable: null,
    consoleErrors: [],
    evidence: ['artifacts/click-to-sound-unplayable.png', 'artifacts/click-to-sound.png'],
    evidenceExists: false,
  };
  let session = null;
  try {
    session = await openDev();
    const { page } = session;
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const url = message.location()?.url ?? '';
      if (isClickNoise(message.text(), url)) return;
      result.consoleErrors.push(`${message.text()} ${url}`);
    });
    page.on('pageerror', (error) => result.consoleErrors.push(error.message));

    await loginWithFakeQr(page);
    const checkbox = page.locator('input[type="checkbox"][data-playlist-id="qq:pl-commute"]');
    await checkbox.waitFor({ state: 'visible', timeout: 10_000 });
    await checkbox.check();
    await page.locator('button.confirm-import').click();
    const total = page.locator('[data-total]');
    await total.waitFor({ state: 'visible', timeout: 20_000 });
    const totalText = (await total.textContent())?.trim() ?? null;
    if (totalText !== '曲库共 3 首') throw new Error(`unexpected import total: ${totalText}`);

    const serviceUrl = HEALTH_URL.replace(/\/api\/health$/, '');
    const postStream = async (trackId) => {
      const res = await fetch(`${serviceUrl}/api/tracks/${encodeURIComponent(trackId)}/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      const body = await res.json().catch(() => null);
      return { status: res.status, body };
    };
    const first = await postStream('qq:tr-1');
    const second = await postStream('qq:tr-1');
    const firstBody = first.body !== null && typeof first.body === 'object' ? first.body : {};
    const secondBody = second.body !== null && typeof second.body === 'object' ? second.body : {};
    result.realStream = {
      status: first.status,
      url: typeof firstBody.url === 'string' ? firstBody.url : null,
      expiresAt: typeof firstBody.expiresAt === 'number' ? firstBody.expiresAt : null,
      quality: typeof firstBody.quality === 'string' ? firstBody.quality : null,
      keys: Object.keys(firstBody).sort(),
    };
    result.realCacheHit =
      second.status === 200 &&
      secondBody.url === firstBody.url &&
      secondBody.expiresAt === firstBody.expiresAt;
    const unplayableRes = await postStream('qq:tr-3');
    const unplayableError = unplayableRes.body?.error ?? null;
    result.realUnplayable = {
      status: unplayableRes.status,
      kind: typeof unplayableError?.kind === 'string' ? unplayableError.kind : null,
      message: typeof unplayableError?.message === 'string' ? unplayableError.message : null,
    };
    const unknownRes = await postStream('qq:tr-999');
    result.realNotFound = {
      status: unknownRes.status,
      error: typeof unknownRes.body?.error === 'string' ? unknownRes.body.error : null,
    };

    const stubTracks = buildStubTracks();
    const wavUrls = stubTracks.map((_, index) => buildToneWavDataUrl(300 + index * 30));
    const streamRequests = [];
    await page.setViewportSize({ width: 1280, height: 1200 });
    await page.route('**/api/library', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'GET' && url.pathname === '/api/library') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ playlists: [], tracks: stubTracks, updatedAt: 1 }),
        });
        return;
      }
      await route.continue();
    });
    await page.route('**/api/tracks/*/stream', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const match = /^\/api\/tracks\/([^/]+)\/stream$/.exec(url.pathname);
      const trackId = match === null ? null : decodeURIComponent(match[1]);
      streamRequests.push({ trackId, at: Date.now() });
      const index = trackId === null ? -1 : stubTracks.findIndex((track) => track.id === trackId);
      if (index < 0) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'trackNotFound' }),
        });
        return;
      }
      if (!stubTracks[index].playable) {
        await route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({ error: { kind: 'unplayable', message: '该歌曲不可播放' } }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ url: wavUrls[index], expiresAt: Date.now() + 300_000, quality: 'high' }),
      });
    });

    await page.reload({ waitUntil: 'commit' });
    await page.waitForFunction(
      (expected) => globalThis.document.querySelector('#server-status')?.textContent?.trim() === expected,
      CONNECTED_TEXT,
      { timeout: STATUS_TIMEOUT_MS, polling: 50 },
    );
    await page.waitForFunction(
      () => {
        const wall = globalThis.window.__wallProbe;
        return (
          wall !== undefined &&
          wall.trackCount === 12 &&
          wall.cardCount === 120 &&
          wall.coverLoaded >= 12 &&
          wall.labelCount > 0
        );
      },
      null,
      { timeout: 20_000, polling: 100 },
    );
    await page.waitForTimeout(500);

    await page.evaluate(() => {
      const probe = { pointerDownAt: null, events: [], states: [] };
      globalThis.__clickProbe = probe;
      window.addEventListener(
        'pointerdown',
        (event) => {
          if (event.target instanceof HTMLCanvasElement) probe.pointerDownAt = performance.now();
        },
        true,
      );
      document.addEventListener(
        'playing',
        (event) => {
          const playingAt = performance.now();
          probe.events.push({
            playingAt,
            pointerDownAt: probe.pointerDownAt,
            deltaMs: probe.pointerDownAt === null ? null : playingAt - probe.pointerDownAt,
          });
        },
        true,
      );
      window.addEventListener('playback:state', (event) => {
        const detail = event.detail;
        if (detail === null || typeof detail !== 'object') return;
        probe.states.push({
          status: typeof detail.status === 'string' ? detail.status : null,
          trackId: typeof detail.trackId === 'string' ? detail.trackId : null,
          message: typeof detail.message === 'string' ? detail.message : null,
        });
      });

      function findLabel(index) {
        const labels = [...document.querySelectorAll('.wall-card-label')];
        return (
          labels.find(
            (node) =>
              node instanceof HTMLElement && node.dataset.index === String(index) && node.style.display !== 'none',
          ) ?? null
        );
      }

      function matrixOf(label) {
        const transform = globalThis.getComputedStyle(label).transform;
        if (transform === '' || transform === 'none') return null;
        try {
          return new DOMMatrix(transform);
        } catch {
          return null;
        }
      }

      function buildCandidates(values) {
        const list = [];
        for (const v of values) {
          for (const u of values) {
            const dx = u - 0.5;
            const dy = v - 0.5;
            list.push({ u, v, score: dx * dx + dy * dy });
          }
        }
        list.sort((a, b) => a.score - b.score);
        return list;
      }

      const innerCandidates = buildCandidates([
        0.5, 0.46, 0.54, 0.42, 0.58, 0.38, 0.62, 0.34, 0.66, 0.3, 0.7, 0.26, 0.74, 0.22, 0.78, 0.18, 0.82, 0.14,
        0.86, 0.1, 0.9,
      ]);
      const outerCandidates = buildCandidates([
        0.5, 0.46, 0.54, 0.42, 0.58, 0.38, 0.62, 0.34, 0.66, 0.3, 0.7, 0.26, 0.74, 0.22, 0.78, 0.18, 0.82, 0.14,
        0.86, 0.1, 0.9, 0.06, 0.94, 0.03, 0.97, 0.98, 0.02,
      ]);

      function findClickPoint(index) {
        const label = findLabel(index);
        if (label === null) return null;
        const matrix = matrixOf(label);
        if (matrix === null) return null;
        const width = globalThis.innerWidth;
        const height = globalThis.innerHeight;
        for (const candidates of [innerCandidates, outerCandidates]) {
          for (const candidate of candidates) {
            const point = matrix.transformPoint(new DOMPoint(candidate.u * 256, candidate.v * 256));
            const x = point.x;
            const y = point.y;
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            if (x < 6 || x > width - 6 || y < 6 || y > height - 6) continue;
            const hit = globalThis.document.elementFromPoint(x, y);
            if (!(hit instanceof HTMLCanvasElement)) continue;
            return { x, y, u: candidate.u, v: candidate.v };
          }
        }
        return null;
      }

      function cardCenterPoint(index) {
        const label = findLabel(index);
        if (label === null) return null;
        const matrix = matrixOf(label);
        if (matrix === null) return null;
        const point = matrix.transformPoint(new DOMPoint(128, 128));
        if (point.x < 4 || point.x > globalThis.innerWidth - 4) return null;
        if (point.y < 4 || point.y > globalThis.innerHeight - 4) return null;
        return { x: point.x, y: point.y };
      }

      function sampleCanvas(x, y) {
        const canvas = document.querySelector('.wall-host canvas');
        if (!(canvas instanceof HTMLCanvasElement)) return null;
        const rect = canvas.getBoundingClientRect();
        const sx = Math.round(((x - rect.left) / rect.width) * canvas.width);
        const sy = Math.round(((y - rect.top) / rect.height) * canvas.height);
        if (sx < 0 || sy < 0 || sx >= canvas.width || sy >= canvas.height) return null;
        const copy = document.createElement('canvas');
        copy.width = canvas.width;
        copy.height = canvas.height;
        const context = copy.getContext('2d');
        if (context === null) return null;
        context.drawImage(canvas, 0, 0);
        const data = context.getImageData(sx, sy, 1, 1).data;
        const r = data[0];
        const g = data[1];
        const b = data[2];
        return { r, g, b, chroma: Math.max(r, g, b) - Math.min(r, g, b) };
      }

      globalThis.__clickHelpers = { findClickPoint, cardCenterPoint, sampleCanvas };
    });

    const unplayableIndex = CLICK_TO_SOUND_UNPLAYABLE_INDEX;
    const unplayableTrack = stubTracks[unplayableIndex];
    const unplayablePoint = await page.evaluate(
      (target) => globalThis.__clickHelpers.findClickPoint(target),
      unplayableIndex,
    );
    if (unplayablePoint === null) throw new Error('unplayable card is not clickable');
    const unplayableClickAt = Date.now();
    await page.mouse.click(unplayablePoint.x, unplayablePoint.y);
    const unplayableFocus = await page.evaluate(() => ({
      index: globalThis.window.__wallProbe?.focusIndex ?? null,
      title: globalThis.window.__wallProbe?.focusTitle ?? null,
    }));
    await page.waitForFunction(
      () => globalThis.document.querySelector('.wall-notice')?.textContent === '该歌曲不可播放',
      null,
      { timeout: 3000, polling: 20 },
    );
    const noticeState = await page.evaluate(() => {
      const element = document.querySelector('.wall-notice');
      if (!(element instanceof HTMLElement)) return null;
      return {
        text: element.textContent,
        role: element.getAttribute('role'),
        live: element.getAttribute('aria-live'),
        visible: element.classList.contains('wall-notice--visible'),
      };
    });
    await page.waitForTimeout(350);
    const unplayableAfter = await page.evaluate(() => ({
      events: globalThis.__clickProbe.events.length,
      states: globalThis.__clickProbe.states.length,
      audioElements: document.querySelectorAll('audio[data-mfr-audio]').length,
    }));
    const unplayableRequests = streamRequests.filter((entry) => entry.trackId === unplayableTrack.id).length;
    const unplayableCenter = await page.evaluate(
      (target) => globalThis.__clickHelpers.cardCenterPoint(target),
      unplayableIndex,
    );
    const unplayablePixel =
      unplayableCenter === null
        ? null
        : await page.evaluate(({ x, y }) => globalThis.__clickHelpers.sampleCanvas(x, y), unplayableCenter);
    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: clickToSoundUnplayablePath });
    await page.waitForFunction(
      () => {
        const element = document.querySelector('.wall-notice');
        return (
          element instanceof HTMLElement &&
          element.textContent === '' &&
          !element.classList.contains('wall-notice--visible')
        );
      },
      null,
      { timeout: 4500, polling: 50 },
    );
    const noticeDismissMs = Date.now() - unplayableClickAt;
    result.unplayable = {
      focusIndex: unplayableFocus.index,
      focusTitle: unplayableFocus.title,
      focusMatched: unplayableFocus.index === unplayableIndex && unplayableFocus.title === unplayableTrack.name,
      notice: noticeState,
      requests: unplayableRequests,
      totalRequestsBeforePlayable: streamRequests.length,
      playingEvents: unplayableAfter.events,
      states: unplayableAfter.states,
      audioElements: unplayableAfter.audioElements,
      chroma: unplayablePixel?.chroma ?? null,
      dismissed: true,
      noticeDismissMs,
    };

    const preferred = [4, 1, 3, 5, 7, 9, 6, 8, 10, 11];
    const clicked = [];
    let playableChroma = null;
    for (let round = 0; round < 10; round += 1) {
      const clickedIndices = new Set(clicked.map((entry) => entry.index));
      let chosen = null;
      for (let attempt = 0; attempt < 12 && chosen === null; attempt += 1) {
        const orders = [preferred, stubTracks.map((_, index) => index)].map((order) =>
          order.filter(
            (index) => !clickedIndices.has(index) && stubTracks[index].playable && index !== unplayableIndex,
          ),
        );
        for (const order of orders) {
          for (const index of order) {
            const point = await page.evaluate(
              (target) => globalThis.__clickHelpers.findClickPoint(target),
              index,
            );
            if (point !== null) {
              chosen = { index, point };
              break;
            }
          }
          if (chosen !== null) break;
        }
        if (chosen === null) await page.waitForTimeout(120);
      }
      if (chosen === null) throw new Error(`no clickable playable card for click ${round + 1}`);
      const track = stubTracks[chosen.index];
      const before = await page.evaluate(() => ({
        events: globalThis.__clickProbe.events.length,
        states: globalThis.__clickProbe.states.length,
      }));
      const requestsBefore = streamRequests.length;
      await page.mouse.click(chosen.point.x, chosen.point.y);
      const focus = await page.evaluate(() => ({
        index: globalThis.window.__wallProbe?.focusIndex ?? null,
        title: globalThis.window.__wallProbe?.focusTitle ?? null,
      }));
      try {
        await page.waitForFunction(
          ({ expectedEvents, trackId }) => {
            const probe = globalThis.__clickProbe;
            if (probe.events.length < expectedEvents) return false;
            const state = probe.states[probe.states.length - 1];
            return state !== undefined && state.status === 'playing' && state.trackId === trackId;
          },
          { expectedEvents: before.events + 1, trackId: track.id },
          { timeout: 4000, polling: 10 },
        );
      } catch {
        const diagnostic = await page.evaluate(() => ({
          events: globalThis.__clickProbe.events,
          states: globalThis.__clickProbe.states.slice(-4),
          notice: document.querySelector('.wall-notice')?.textContent ?? null,
          audioElements: document.querySelectorAll('audio[data-mfr-audio]').length,
        }));
        throw new Error(
          `no playing event for ${track.id} at (${chosen.point.x.toFixed(1)},${chosen.point.y.toFixed(1)}): ${JSON.stringify(diagnostic)}`,
        );
      }
      await page.waitForFunction(
        () => {
          const audio = document.querySelector('audio[data-mfr-audio]');
          return (
            audio instanceof HTMLAudioElement &&
            audio.paused === false &&
            audio.currentTime > 0.02
          );
        },
        null,
        { timeout: 2000, polling: 20 },
      );
      const after = await page.evaluate(
        ({ fromEvents, fromStates }) => {
          const probe = globalThis.__clickProbe;
          const audio = document.querySelector('audio[data-mfr-audio]');
          return {
            newEvents: probe.events.slice(fromEvents),
            newStates: probe.states.slice(fromStates),
            audio:
              audio instanceof HTMLAudioElement
                ? { currentTime: audio.currentTime, paused: audio.paused }
                : null,
          };
        },
        { fromEvents: before.events, fromStates: before.states },
      );
      if (playableChroma === null) {
        const center = await page.evaluate(
          (target) => globalThis.__clickHelpers.cardCenterPoint(target),
          chosen.index,
        );
        if (center !== null) {
          const pixel = await page.evaluate(
            ({ x, y }) => globalThis.__clickHelpers.sampleCanvas(x, y),
            center,
          );
          if (pixel !== null) playableChroma = pixel.chroma;
        }
      }
      const newRequests = streamRequests.slice(requestsBefore);
      const event = after.newEvents[0] ?? null;
      clicked.push({
        index: chosen.index,
        trackId: track.id,
        focusIndex: focus.index,
        focusTitle: focus.title,
        focusImmediate: focus.index === chosen.index && focus.title === track.name,
        latencyMs: event !== null && typeof event.deltaMs === 'number' ? Math.round(event.deltaMs) : null,
        playingEvents: after.newEvents.length,
        requestIds: newRequests.map((entry) => entry.trackId),
        currentTime: after.audio?.currentTime ?? null,
        paused: after.audio?.paused ?? null,
        stateStatus: after.newStates[after.newStates.length - 1]?.status ?? null,
      });
    }
    result.playableChroma = playableChroma;
    result.clickedCards = clicked;
    result.distinctClicked = new Set(clicked.map((entry) => entry.trackId)).size;
    const deltas = clicked
      .map((entry) => entry.latencyMs)
      .filter((value) => typeof value === 'number')
      .sort((a, b) => a - b);
    if (deltas.length > 0) {
      const p95Index = Math.min(deltas.length - 1, Math.ceil(deltas.length * 0.95) - 1);
      result.p95Ms = deltas[Math.max(0, p95Index)];
      result.maxMs = deltas[deltas.length - 1];
    }
    await page.screenshot({ path: clickToSoundScreenshotPath });

    const unplayableChroma = result.unplayable.chroma;
    result.ok =
      result.realStream?.status === 200 &&
      typeof result.realStream.url === 'string' &&
      typeof result.realStream.expiresAt === 'number' &&
      typeof result.realStream.quality === 'string' &&
      result.realStream.keys.length === 3 &&
      result.realStream.keys.join(',') === 'expiresAt,quality,url' &&
      result.realCacheHit &&
      result.realUnplayable?.status === 422 &&
      result.realUnplayable.kind === 'unplayable' &&
      result.realUnplayable.message === '该歌曲不可播放' &&
      result.realNotFound?.status === 404 &&
      result.realNotFound.error === 'trackNotFound' &&
      clicked.length === 10 &&
      result.distinctClicked === 10 &&
      clicked.every(
        (entry) =>
          entry.focusImmediate &&
          typeof entry.latencyMs === 'number' &&
          entry.latencyMs > 0 &&
          entry.playingEvents >= 1 &&
          entry.requestIds.length === 1 &&
          entry.requestIds[0] === entry.trackId &&
          typeof entry.currentTime === 'number' &&
          entry.currentTime > 0.02 &&
          entry.paused === false &&
          entry.stateStatus === 'playing',
      ) &&
      result.p95Ms !== null &&
      result.p95Ms <= CLICK_TO_SOUND_LIMIT_MS &&
      result.unplayable.focusIndex === unplayableIndex &&
      result.unplayable.focusMatched === true &&
      result.unplayable.notice?.text === '该歌曲不可播放' &&
      result.unplayable.notice.role === 'status' &&
      result.unplayable.notice.live === 'polite' &&
      result.unplayable.notice.visible === true &&
      result.unplayable.requests === 0 &&
      result.unplayable.totalRequestsBeforePlayable === 0 &&
      result.unplayable.playingEvents === 0 &&
      result.unplayable.audioElements === 0 &&
      result.unplayable.noticeDismissMs >= 2000 &&
      result.unplayable.noticeDismissMs <= 4000 &&
      unplayableChroma !== null &&
      playableChroma !== null &&
      unplayableChroma <= 20 &&
      playableChroma >= 60 &&
      unplayableChroma < playableChroma * 0.35 &&
      result.consoleErrors.length === 0 &&
      existsSync(clickToSoundScreenshotPath) &&
      existsSync(clickToSoundUnplayablePath);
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
  result.evidenceExists = existsSync(clickToSoundScreenshotPath) && existsSync(clickToSoundUnplayablePath);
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
    'click-to-sound': runClickToSound,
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
