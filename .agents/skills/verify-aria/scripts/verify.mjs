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
  'node .agents/skills/verify-aria/scripts/verify.mjs boot | app --scenario qr-show | app --scenario playlist | app --scenario importing | app --scenario click-to-sound | app --scenario playbar | app --scenario queue-panel';
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZcAAAAASUVORK5CYII=';
const IMPORT_FPS_LIMIT = 55;
const playlistScreenshotPath = join(artifactsDir, 'playlist-import.png');
const importingScreenshotPath = join(artifactsDir, 'importing.png');
const clickToSoundScreenshotPath = join(artifactsDir, 'click-to-sound.png');
const clickToSoundUnplayablePath = join(artifactsDir, 'click-to-sound-unplayable.png');
const CLICK_TO_SOUND_LIMIT_MS = 2000;
const CLICK_TO_SOUND_UNPLAYABLE_INDEX = 2;
const playbarScreenshotPath = join(artifactsDir, 'playbar.png');
const queuePanelScreenshotPath = join(artifactsDir, 'queue-panel.png');
const PLAYBAR_SEEK_LIMIT_MS = 200;
const QUEUE_PANEL_FPS_LIMIT = 55;
const PLAYBAR_UNPLAYABLE_INDEX = 2;
const PLAYBAR_TRACK_COUNT = 5;
const PLAYBAR_TONE_SECONDS = 12;
const PLAYBAR_TONES_HZ = [330, 392, 440, 494, 523];
const PLAYBAR_DRAG_RATIOS = [0.55, 0.35, 0.7, 0.25, 0.6];
const PLAYBAR_TAIL_RATIO = 0.95;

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
      body.service === 'aria' &&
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

function formatPlaybarTime(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function buildPlaybarTracks() {
  const colors = ['#ff6a00', '#22c55e', '#64748b', '#06b6d4', '#8b5cf6'];
  return Array.from({ length: PLAYBAR_TRACK_COUNT }, (_, index) => ({
    id: `qq:pb-${index}`,
    provider: 'qq',
    remoteId: `pb-${index}`,
    name: `播放条测试 ${index + 1}`,
    artists: ['验证歌手'],
    album: '验证专辑',
    coverUrl: buildStubCoverDataUrl(colors[index]),
    durationMs: PLAYBAR_TONE_SECONDS * 1000,
    playable: index !== PLAYBAR_UNPLAYABLE_INDEX,
    playlistIds: ['qq:pl-pb'],
    order: index,
    playlistOrders: { 'qq:pl-pb': index },
  }));
}

async function readPlaybarSnapshot(page) {
  return await page.evaluate(() => {
    const audio = document.querySelector('audio[data-mfr-audio]');
    const probe = globalThis.window.__wallProbe ?? null;
    const slider = document.querySelector('.playbar__progress');
    const cover = document.querySelector('.playbar__cover');
    const prev = document.querySelector('button[aria-label="上一首"]');
    const next = document.querySelector('button[aria-label="下一首"]');
    const toggle = document.querySelector('.playbar__btn--primary');
    const region = document.querySelector('.playbar');
    const focusbar = document.querySelector('.focusbar');
    const rectOf = (element) => {
      if (!(element instanceof HTMLElement)) return null;
      const rect = element.getBoundingClientRect();
      return {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
      };
    };
    return {
      regionRole: region?.getAttribute('role') ?? null,
      regionLabel: region?.getAttribute('aria-label') ?? null,
      title: document.querySelector('.playbar__title')?.textContent ?? null,
      artist: document.querySelector('.playbar__artist')?.textContent ?? null,
      focusbarTitle: document.querySelector('.focusbar__title')?.textContent ?? null,
      focusIndex: probe?.focusIndex ?? null,
      focusProbeTitle: probe?.focusTitle ?? null,
      toggleLabel: toggle?.getAttribute('aria-label') ?? null,
      prevDisabled: prev instanceof HTMLButtonElement ? prev.disabled : null,
      nextDisabled: next instanceof HTMLButtonElement ? next.disabled : null,
      slider:
        slider instanceof HTMLElement
          ? {
              role: slider.getAttribute('role'),
              label: slider.getAttribute('aria-label'),
              min: slider.getAttribute('aria-valuemin'),
              max: slider.getAttribute('aria-valuemax'),
              now: slider.getAttribute('aria-valuenow'),
              tabIndex: slider.getAttribute('tabindex'),
            }
          : null,
      currentText: document.querySelector('.playbar__time--current')?.textContent ?? null,
      durationText: document.querySelector('.playbar__time--duration')?.textContent ?? null,
      fillWidth: document.querySelector('.playbar__progress-fill')?.style.width ?? null,
      hoverText: document.querySelector('.playbar__hover-time')?.textContent ?? null,
      hoverVisible: document.querySelector('.playbar__hover-time')?.getAttribute('data-visible') ?? null,
      cover:
        cover instanceof HTMLImageElement
          ? { kind: 'img', src: cover.getAttribute('src'), complete: cover.complete, naturalWidth: cover.naturalWidth }
          : cover instanceof HTMLElement
            ? {
                kind: 'empty',
                empty: cover.classList.contains('playbar__cover--empty'),
                text: cover.textContent,
              }
            : null,
      volumeValue: document.querySelector('input.playbar__volume')?.value ?? null,
      muteLabel:
        document.querySelector('button[aria-label="静音"], button[aria-label="取消静音"]')?.getAttribute('aria-label') ??
        null,
      audio:
        audio instanceof HTMLAudioElement
          ? {
              currentTime: audio.currentTime,
              paused: audio.paused,
              muted: audio.muted,
              volume: audio.volume,
              duration: audio.duration,
              src: audio.getAttribute('src')?.slice(0, 48) ?? null,
            }
          : null,
      audioElements: document.querySelectorAll('audio[data-mfr-audio]').length,
      layout: {
        playbar: rectOf(region),
        focusbar: rectOf(focusbar),
        viewport: { width: globalThis.innerWidth, height: globalThis.innerHeight },
      },
    };
  });
}

async function waitForPlaybarTrack(page, expected, timeout = 6000) {
  await page.waitForFunction(
    ({ name, artist, index }) => {
      const probe = globalThis.window.__wallProbe;
      const title = document.querySelector('.playbar__title')?.textContent ?? null;
      const artistText = document.querySelector('.playbar__artist')?.textContent ?? null;
      const focusTitle = document.querySelector('.focusbar__title')?.textContent ?? null;
      const audio = document.querySelector('audio[data-mfr-audio]');
      const toggle = document.querySelector('.playbar__btn--primary')?.getAttribute('aria-label');
      const slider = document.querySelector('.playbar__progress');
      const max = Number(slider?.getAttribute('aria-valuemax') ?? 0);
      return (
        title === name &&
        artistText === artist &&
        focusTitle === `${name} - ${artist}` &&
        probe?.focusIndex === index &&
        probe?.focusTitle === name &&
        audio instanceof HTMLAudioElement &&
        audio.paused === false &&
        audio.currentTime > 0.02 &&
        audio.currentTime < 2 &&
        toggle === '暂停' &&
        max > 1000
      );
    },
    { name: expected.track.name, artist: expected.track.artists[0], index: expected.index },
    { timeout, polling: 25 },
  );
}

async function installCardPointHelpers(page) {
  await page.evaluate(() => {
    function findLabel(index) {
      return (
        [...document.querySelectorAll('.wall-card-label')].find(
          (node) =>
            node instanceof HTMLElement &&
            node.dataset.index === String(index) &&
            node.style.display !== 'none',
        ) ?? null
      );
    }

    function findClickPoint(index) {
      const label = findLabel(index);
      if (label === null) return null;
      const transform = globalThis.getComputedStyle(label).transform;
      if (transform === '' || transform === 'none') return null;
      let matrix;
      try {
        matrix = new DOMMatrix(transform);
      } catch {
        return null;
      }
      const values = [0.5, 0.46, 0.54, 0.42, 0.58, 0.38, 0.62, 0.34, 0.66, 0.3, 0.7, 0.26, 0.74, 0.22, 0.78, 0.18, 0.82, 0.14];
      const candidates = [];
      for (const u of values) {
        for (const v of values) {
          candidates.push({ u, v, score: (u - 0.5) ** 2 + (v - 0.5) ** 2 });
        }
      }
      candidates.sort((a, b) => a.score - b.score);
      const width = globalThis.innerWidth;
      const height = globalThis.innerHeight;
      for (const candidate of candidates) {
        const point = matrix.transformPoint(new DOMPoint(candidate.u * 256, candidate.v * 256));
        const x = point.x;
        const y = point.y;
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x < 6 || x > width - 6 || y < 6 || y > height - 6) continue;
        if (globalThis.document.elementFromPoint(x, y) instanceof HTMLCanvasElement) {
          return { x, y };
        }
      }
      return null;
    }

    function findLabelCenter(index) {
      const label = findLabel(index);
      if (label === null) return null;
      const transform = globalThis.getComputedStyle(label).transform;
      if (transform === '' || transform === 'none') return null;
      let matrix;
      try {
        matrix = new DOMMatrix(transform);
      } catch {
        return null;
      }
      const point = matrix.transformPoint(new DOMPoint(128, 128));
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
      return { x: point.x, y: point.y };
    }

    globalThis.__queueCardPoint = findClickPoint;
    globalThis.__queueLabelCenter = findLabelCenter;
  });
}

async function queueCardPoint(page, index) {
  let point = null;
  for (let attempt = 0; attempt < 18 && point === null; attempt += 1) {
    point = await page.evaluate((target) => globalThis.__queueCardPoint(target), index);
    if (point === null) await page.waitForTimeout(100);
  }
  if (point === null) {
    point = await page.evaluate((target) => globalThis.__queueLabelCenter(target), index);
  }
  return point;
}

async function readQueuePanelSnapshot(page) {
  return await page.evaluate(() => {
    const probe = globalThis.window.__wallProbe ?? null;
    const audio = document.querySelector('audio[data-mfr-audio]');
    const playbar = document.querySelector('.playbar');
    const panel = document.querySelector('.queue-panel');
    const focusbar = document.querySelector('.focusbar');
    const currentRow = document.querySelector('.queue-panel__item[aria-current="true"]');
    const rectOf = (element) => {
      if (!(element instanceof HTMLElement)) return null;
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
    };
    return {
      playbarTitle: document.querySelector('.playbar__title')?.textContent ?? null,
      playbarArtist: document.querySelector('.playbar__artist')?.textContent ?? null,
      playbarCurrent: document.querySelector('.playbar__time--current')?.textContent ?? null,
      playbarDuration: document.querySelector('.playbar__time--duration')?.textContent ?? null,
      playbarPercent:
        Number(document.querySelector('.playbar__progress')?.getAttribute('aria-valuemax') ?? 0) > 0
          ? (Number(document.querySelector('.playbar__progress')?.getAttribute('aria-valuenow') ?? 0) /
              Number(document.querySelector('.playbar__progress')?.getAttribute('aria-valuemax') ?? 1)) *
            100
          : 0,
      focusIndex: probe?.focusIndex ?? null,
      focusTitle: probe?.focusTitle ?? null,
      focusArtist: probe?.focusArtist ?? null,
      focusbarTitle: document.querySelector('.focusbar__title')?.textContent ?? null,
      focusPercent: Number(
        document.querySelector('.focusbar__progress')?.getAttribute('aria-valuenow') ?? Number.NaN,
      ),
      focusTime:
        document.querySelector('.focusbar__progress')?.getAttribute('aria-valuetext') ?? null,
      queueTitle: document.querySelector('.queue-panel__title')?.textContent ?? null,
      queueArtist: document.querySelector('.queue-panel__artist')?.textContent ?? null,
      queueCurrent: document.querySelector('.queue-panel__current-time')?.textContent ?? null,
      queueDuration: document.querySelector('.queue-panel__duration-time')?.textContent ?? null,
      queuePercent:
        Number(document.querySelector('.queue-panel__progress')?.getAttribute('aria-valuemax') ?? 0) > 0
          ? (Number(document.querySelector('.queue-panel__progress')?.getAttribute('aria-valuenow') ?? 0) /
              Number(document.querySelector('.queue-panel__progress')?.getAttribute('aria-valuemax') ?? 1)) *
            100
          : 0,
      activeTitle: currentRow?.querySelector('.queue-panel__item-title')?.textContent ?? null,
      order: [...document.querySelectorAll('.queue-panel__item-title')].map(
        (element) => element.textContent,
      ),
      panelOpen: panel instanceof HTMLElement,
      panelExpanded:
        document
          .querySelector('button[aria-label="播放队列"], button[aria-label="关闭播放队列"]')
          ?.getAttribute('aria-expanded') ?? null,
      panelRect: rectOf(panel),
      focusRect: rectOf(focusbar),
      playbarRect: rectOf(playbar),
      activeElementLabel: document.activeElement?.getAttribute('aria-label') ?? null,
      noticeText: document.querySelector('.wall-notice')?.textContent?.trim() ?? null,
      noticeVisible:
        document.querySelector('.wall-notice')?.classList.contains('wall-notice--visible') ?? false,
      menuOpen: document.querySelector('.wall-card-menu:not([hidden])') !== null,
      currentTimeMs:
        audio instanceof HTMLAudioElement && Number.isFinite(audio.currentTime)
          ? Math.round(audio.currentTime * 1000)
          : null,
    };
  });
}

async function waitForQueuePanelTrack(page, expected, timeout = 6000) {
  await page.waitForFunction(
    ({ name, artist }) => {
      const probe = globalThis.window.__wallProbe;
      const playbarTitle = document.querySelector('.playbar__title')?.textContent ?? null;
      const queueTitle = document.querySelector('.queue-panel__title')?.textContent ?? null;
      const activeTitle =
        document.querySelector('.queue-panel__item[aria-current="true"] .queue-panel__item-title')
          ?.textContent ?? null;
      const focusTitle = document.querySelector('.focusbar__title')?.textContent ?? null;
      const audio = document.querySelector('audio[data-mfr-audio]');
      return (
        playbarTitle === name &&
        queueTitle === name &&
        activeTitle === name &&
        focusTitle === `${name} - ${artist}` &&
        probe?.focusTitle === name &&
        audio instanceof HTMLAudioElement &&
        audio.paused === false &&
        audio.currentTime > 0.02 &&
        audio.currentTime < 3
      );
    },
    { name: expected.name, artist: expected.artists[0] },
    { timeout, polling: 25 },
  );
}

async function runPlaybar() {
  const stubTracks = buildPlaybarTracks();
  const result = {
    ok: false,
    scenario: 'playbar',
    limitMs: PLAYBAR_SEEK_LIMIT_MS,
    initial: null,
    firstPlay: null,
    coverLoaded: false,
    navigation: [],
    pauseResume: null,
    hover: [],
    seekSamples: [],
    seekP95Ms: null,
    seekMaxMs: null,
    volumeMute: null,
    autoNext: [],
    fixturePlaybarCount: null,
    consoleErrors: [],
    evidence: ['artifacts/playbar.png'],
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

    const wavUrls = stubTracks.map((_, index) =>
      buildToneWavDataUrl(PLAYBAR_TONES_HZ[index], PLAYBAR_TONE_SECONDS),
    );
    const streamRequests = [];
    await page.setViewportSize({ width: 1280, height: 900 });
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
      (expected) => {
        const wall = globalThis.window.__wallProbe;
        return (
          wall !== undefined &&
          wall.trackCount === expected &&
          wall.cardCount === 120 &&
          wall.coverLoaded >= expected &&
          wall.labelCount > 0
        );
      },
      PLAYBAR_TRACK_COUNT,
      { timeout: 20_000, polling: 100 },
    );
    await page.waitForTimeout(400);

    result.initial = await readPlaybarSnapshot(page);
    if (result.initial.regionRole !== 'region' || result.initial.regionLabel !== '播放条') {
      throw new Error('playbar region missing');
    }

    await page.evaluate(() => {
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
            if (hit instanceof HTMLCanvasElement) return { x, y };
          }
        }
        return null;
      }

      globalThis.__playbarHelpers = { findClickPoint };
    });

    const startTrack = stubTracks[1];
    const startIndex = 1;
    let point = null;
    for (let attempt = 0; attempt < 12 && point === null; attempt += 1) {
      point = await page.evaluate(
        (target) => globalThis.__playbarHelpers.findClickPoint(target),
        startIndex,
      );
      if (point === null) await page.waitForTimeout(120);
    }
    if (point === null) throw new Error('first visible playable card is not clickable');
    const requestsBeforeFirst = streamRequests.length;
    await page.mouse.click(point.x, point.y);
    await waitForPlaybarTrack(page, { track: startTrack, index: startIndex });
    await page.waitForFunction(
      () => {
        const cover = document.querySelector('.playbar__cover');
        return cover instanceof HTMLImageElement && cover.complete && cover.naturalWidth > 0;
      },
      null,
      { timeout: 3000, polling: 50 },
    );
    const firstSnapshot = await readPlaybarSnapshot(page);
    result.coverLoaded =
      firstSnapshot.cover?.kind === 'img' &&
      firstSnapshot.cover.complete === true &&
      firstSnapshot.cover.naturalWidth > 0 &&
      typeof firstSnapshot.cover.src === 'string' &&
      firstSnapshot.cover.src.startsWith('data:image/svg+xml');
    result.firstPlay = {
      snapshot: firstSnapshot,
      focusMatched:
        firstSnapshot.focusIndex === startIndex &&
        firstSnapshot.focusProbeTitle === startTrack.name &&
        firstSnapshot.focusbarTitle === `${startTrack.name} - 验证歌手` &&
        firstSnapshot.title === startTrack.name &&
        firstSnapshot.artist === '验证歌手',
      requestIds: streamRequests.slice(requestsBeforeFirst).map((entry) => entry.trackId),
      titleMatchesFocusCard: firstSnapshot.title === firstSnapshot.focusProbeTitle,
    };

    // prev / next navigation including wrap-around and skipping the unplayable track.
    // Queue rotated at the clicked track (stub index 1): [1, 3, 4, 0].
    const navSteps = [
      { button: '下一首', track: stubTracks[3], index: 3 },
      { button: '下一首', track: stubTracks[4], index: 4 },
      { button: '下一首', track: stubTracks[0], index: 0 },
      { button: '下一首', track: stubTracks[1], index: 1 },
      { button: '上一首', track: stubTracks[0], index: 0 },
      { button: '上一首', track: stubTracks[4], index: 4 },
    ];
    for (const step of navSteps) {
      const requestsBefore = streamRequests.length;
      await page.locator(`button[aria-label="${step.button}"]`).click();
      await waitForPlaybarTrack(page, { track: step.track, index: step.index });
      const snapshot = await readPlaybarSnapshot(page);
      result.navigation.push({
        button: step.button,
        expected: step.track.id,
        expectedIndex: step.index,
        title: snapshot.title,
        artist: snapshot.artist,
        focusIndex: snapshot.focusIndex,
        focusProbeTitle: snapshot.focusProbeTitle,
        focusbarTitle: snapshot.focusbarTitle,
        requestIds: streamRequests.slice(requestsBefore).map((entry) => entry.trackId),
        matched:
          snapshot.title === step.track.name &&
          snapshot.focusIndex === step.index &&
          snapshot.focusProbeTitle === step.track.name &&
          snapshot.focusbarTitle === `${step.track.name} - 验证歌手`,
      });
    }

    // pause / resume
    await page.locator('button[aria-label="暂停"]').click();
    await page.waitForFunction(
      () => {
        const audio = document.querySelector('audio[data-mfr-audio]');
        const toggle = document.querySelector('.playbar__btn--primary')?.getAttribute('aria-label');
        return audio instanceof HTMLAudioElement && audio.paused === true && toggle === '播放';
      },
      null,
      { timeout: 2000, polling: 20 },
    );
    const pausedSnapshot = await readPlaybarSnapshot(page);
    await page.waitForTimeout(180);
    const pausedLater = await readPlaybarSnapshot(page);
    await page.locator('button[aria-label="播放"]').click();
    await page.waitForFunction(
      () => {
        const audio = document.querySelector('audio[data-mfr-audio]');
        const toggle = document.querySelector('.playbar__btn--primary')?.getAttribute('aria-label');
        return audio instanceof HTMLAudioElement && audio.paused === false && toggle === '暂停';
      },
      null,
      { timeout: 2000, polling: 20 },
    );
    result.pauseResume = {
      pausedLabel: pausedSnapshot.toggleLabel,
      pausedTitle: pausedSnapshot.title,
      pausedTime: pausedSnapshot.audio?.currentTime ?? null,
      heldWhilePaused:
        typeof pausedSnapshot.audio?.currentTime === 'number' &&
        typeof pausedLater.audio?.currentTime === 'number' &&
        Math.abs(pausedLater.audio.currentTime - pausedSnapshot.audio.currentTime) < 0.01,
      resumedLabel: (await readPlaybarSnapshot(page)).toggleLabel,
      resumedPaused: (await readPlaybarSnapshot(page)).audio?.paused ?? null,
    };

    // hover time over the progress bar
    const sliderRect = await page.evaluate(() => {
      const slider = document.querySelector('.playbar__progress');
      if (!(slider instanceof HTMLElement)) return null;
      const rect = slider.getBoundingClientRect();
      return {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        max: Number(slider.getAttribute('aria-valuemax')),
      };
    });
    if (sliderRect === null) throw new Error('progress slider missing');
    const sliderY = sliderRect.y + sliderRect.height / 2;
    for (const ratio of [0.25, 0.5]) {
      const expectedText = formatPlaybarTime(ratio * sliderRect.max);
      await page.mouse.move(sliderRect.x + sliderRect.width * ratio, sliderY);
      await page.waitForFunction(
        (expected) => {
          const hover = document.querySelector('.playbar__hover-time');
          return (
            hover instanceof HTMLElement &&
            hover.dataset.visible === 'true' &&
            hover.classList.contains('playbar__hover-time--visible') &&
            hover.textContent === expected
          );
        },
        expectedText,
        { timeout: 1000, polling: 20 },
      );
      const hoverSnapshot = await readPlaybarSnapshot(page);
      result.hover.push({
        ratio,
        expectedText,
        text: hoverSnapshot.hoverText,
        visible: hoverSnapshot.hoverVisible,
        matched: hoverSnapshot.hoverText === expectedText && hoverSnapshot.hoverVisible === 'true',
      });
    }
    await page.mouse.move(sliderRect.x - 30, sliderY);
    await page.waitForFunction(
      () => {
        const hover = document.querySelector('.playbar__hover-time');
        return (
          hover instanceof HTMLElement && hover.dataset.visible === 'false' && hover.textContent === ''
        );
      },
      null,
      { timeout: 1000, polling: 20 },
    );

    // page-side seek probe: pointerup on the progress bar to <audio> seeked
    await page.evaluate(() => {
      const probe = { pointerUpAt: null, seeks: [] };
      globalThis.__seekProbe = probe;
      document.addEventListener(
        'pointerup',
        (event) => {
          const target = event.target;
          if (target instanceof Element && target.closest('.playbar__progress') !== null) {
            probe.pointerUpAt = performance.now();
          }
        },
        true,
      );
      document.addEventListener(
        'seeked',
        (event) => {
          const target = event.target;
          if (target instanceof HTMLAudioElement && target.dataset.mfrAudio !== undefined) {
            const at = performance.now();
            probe.seeks.push({
              at,
              pointerUpAt: probe.pointerUpAt,
              deltaMs: probe.pointerUpAt === null ? null : at - probe.pointerUpAt,
            });
          }
        },
        true,
      );
    });

    const progressMetrics = async () =>
      await page.evaluate(() => {
        const slider = document.querySelector('.playbar__progress');
        if (!(slider instanceof HTMLElement)) return null;
        const audio = document.querySelector('audio[data-mfr-audio]');
        return {
          min: Number(slider.getAttribute('aria-valuemin')),
          max: Number(slider.getAttribute('aria-valuemax')),
          now: Number(slider.getAttribute('aria-valuenow')),
          currentText: document.querySelector('.playbar__time--current')?.textContent ?? null,
          durationText: document.querySelector('.playbar__time--duration')?.textContent ?? null,
          fillWidth: document.querySelector('.playbar__progress-fill')?.style.width ?? null,
          audioTime: audio instanceof HTMLAudioElement ? audio.currentTime : null,
          audioPaused: audio instanceof HTMLAudioElement ? audio.paused : null,
          seeks: globalThis.__seekProbe?.seeks.length ?? 0,
        };
      });

    const performDrag = async (ratio) => {
      const rect = await page.evaluate(() => {
        const slider = document.querySelector('.playbar__progress');
        if (!(slider instanceof HTMLElement)) return null;
        const r = slider.getBoundingClientRect();
        return {
          x: r.left,
          y: r.top,
          width: r.width,
          height: r.height,
          max: Number(slider.getAttribute('aria-valuemax')),
        };
      });
      if (rect === null) throw new Error('progress slider missing during drag');
      const y = rect.y + rect.height / 2;
      const before = await progressMetrics();
      await page.mouse.move(rect.x + rect.width * 0.06, y);
      await page.mouse.down();
      await page.mouse.move(rect.x + rect.width * ratio, y, { steps: 6 });
      const during = await page.evaluate(() => {
        const slider = document.querySelector('.playbar__progress');
        const hover = document.querySelector('.playbar__hover-time');
        const fill = document.querySelector('.playbar__progress-fill');
        const audio = document.querySelector('audio[data-mfr-audio]');
        return {
          seeks: globalThis.__seekProbe.seeks.length,
          now: Number(slider?.getAttribute('aria-valuenow') ?? Number.NaN),
          hoverText: hover?.textContent ?? null,
          hoverVisible: hover instanceof HTMLElement ? hover.dataset.visible ?? null : null,
          fillWidth: fill instanceof HTMLElement ? fill.style.width : null,
          audioTime: audio instanceof HTMLAudioElement ? audio.currentTime : null,
        };
      });
      await page.mouse.up();
      await page.waitForFunction(
        (count) => (globalThis.__seekProbe?.seeks.length ?? 0) > count,
        before?.seeks ?? 0,
        { timeout: 1500, polling: 5 },
      );
      const after = await progressMetrics();
      const seek = await page.evaluate(() => {
        const seeks = globalThis.__seekProbe.seeks;
        return seeks[seeks.length - 1] ?? null;
      });
      await page.waitForTimeout(320);
      const later = await progressMetrics();
      return { targetMs: ratio * rect.max, before, during, after, later, seek };
    };

    for (const ratio of PLAYBAR_DRAG_RATIOS) {
      const drag = await performDrag(ratio);
      const { targetMs, before, during, after, later, seek } = drag;
      const deltaMs = seek !== null && typeof seek.deltaMs === 'number' ? Math.round(seek.deltaMs) : null;
      const sample = {
        ratio,
        targetMs: Math.round(targetMs),
        duringNow: Math.round(during.now),
        duringHoverText: during.hoverText,
        duringHoverVisible: during.hoverVisible,
        noSeekDuringDrag: during.seeks === (before?.seeks ?? 0),
        noJumpDuringDrag:
          typeof during.audioTime === 'number' &&
          typeof before?.audioTime === 'number' &&
          Math.abs(during.audioTime - before.audioTime) < 1,
        deltaMs,
        audioTimeMs: after !== null && after.audioTime !== null ? Math.round(after.audioTime * 1000) : null,
        barNow: after?.now ?? null,
        barCurrentText: after?.currentText ?? null,
        barDurationText: after?.durationText ?? null,
        fillWidth: after?.fillWidth ?? null,
        advancedMs:
          later !== null && later.audioTime !== null && after !== null && after.audioTime !== null
            ? Math.round((later.audioTime - after.audioTime) * 1000)
            : null,
      };
      sample.matched =
        sample.noSeekDuringDrag &&
        sample.noJumpDuringDrag &&
        during.now > 0 &&
        Math.abs(during.now - targetMs) <= 60 &&
        during.hoverText === formatPlaybarTime(targetMs) &&
        during.hoverVisible === 'true' &&
        typeof deltaMs === 'number' &&
        deltaMs > 0 &&
        deltaMs <= PLAYBAR_SEEK_LIMIT_MS &&
        sample.audioTimeMs !== null &&
        Math.abs(sample.audioTimeMs - targetMs) <= 1500 &&
        after?.audioPaused === false &&
        sample.barNow !== null &&
        Math.abs(sample.barNow - targetMs) <= 1500 &&
        sample.barCurrentText === formatPlaybarTime(sample.barNow ?? 0) &&
        sample.barDurationText === formatPlaybarTime(after?.max ?? 0) &&
        typeof sample.fillWidth === 'string' &&
        Math.abs(
          Number.parseFloat(sample.fillWidth) -
            (after !== null && after.max > 0 ? (sample.barNow / after.max) * 100 : 0),
        ) <= 2.5 &&
        typeof sample.advancedMs === 'number' &&
        sample.advancedMs >= 80;
      result.seekSamples.push(sample);
    }
    const seekDeltas = result.seekSamples
      .map((sample) => sample.deltaMs)
      .filter((value) => typeof value === 'number')
      .sort((a, b) => a - b);
    if (seekDeltas.length > 0) {
      const p95Index = Math.min(seekDeltas.length - 1, Math.ceil(seekDeltas.length * 0.95) - 1);
      result.seekP95Ms = seekDeltas[Math.max(0, p95Index)];
      result.seekMaxMs = seekDeltas[seekDeltas.length - 1];
    }

    // mute and volume
    const beforeMute = await readPlaybarSnapshot(page);
    await page.locator('button[aria-label="静音"]').click();
    await page.waitForFunction(
      () => {
        const audio = document.querySelector('audio[data-mfr-audio]');
        return (
          audio instanceof HTMLAudioElement &&
          audio.muted === true &&
          document.querySelector('button[aria-label="取消静音"]') !== null
        );
      },
      null,
      { timeout: 1000, polling: 20 },
    );
    const mutedSnapshot = await readPlaybarSnapshot(page);
    await page.locator('button[aria-label="取消静音"]').click();
    await page.waitForFunction(
      () => {
        const audio = document.querySelector('audio[data-mfr-audio]');
        return (
          audio instanceof HTMLAudioElement &&
          audio.muted === false &&
          document.querySelector('button[aria-label="静音"]') !== null
        );
      },
      null,
      { timeout: 1000, polling: 20 },
    );
    const unmutedSnapshot = await readPlaybarSnapshot(page);
    await page.evaluate(() => {
      const input = document.querySelector('input.playbar__volume');
      if (!(input instanceof HTMLInputElement)) throw new Error('volume input missing');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, '40');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(
      () => {
        const audio = document.querySelector('audio[data-mfr-audio]');
        const input = document.querySelector('input.playbar__volume');
        return (
          audio instanceof HTMLAudioElement &&
          Math.abs(audio.volume - 0.4) < 0.005 &&
          input instanceof HTMLInputElement &&
          input.value === '40'
        );
      },
      null,
      { timeout: 1000, polling: 20 },
    );
    const volumeSnapshot = await readPlaybarSnapshot(page);
    result.volumeMute = {
      initialLabel: beforeMute.muteLabel,
      mutedLabel: mutedSnapshot.muteLabel,
      muted: mutedSnapshot.audio?.muted ?? null,
      unmutedLabel: unmutedSnapshot.muteLabel,
      unmuted: unmutedSnapshot.audio?.muted ?? null,
      volumeValue: volumeSnapshot.volumeValue,
      volume: volumeSnapshot.audio?.volume ?? null,
      matched:
        beforeMute.muteLabel === '静音' &&
        mutedSnapshot.muteLabel === '取消静音' &&
        mutedSnapshot.audio?.muted === true &&
        unmutedSnapshot.muteLabel === '静音' &&
        unmutedSnapshot.audio?.muted === false &&
        volumeSnapshot.volumeValue === '40' &&
        typeof volumeSnapshot.audio?.volume === 'number' &&
        Math.abs(volumeSnapshot.audio.volume - 0.4) < 0.005,
    };

    // layout: playbar below focusbar without overlap, inside viewport
    const layout = (await readPlaybarSnapshot(page)).layout;
    result.layout = {
      playbar: layout.playbar,
      focusbar: layout.focusbar,
      viewport: layout.viewport,
      noOverlap:
        layout.playbar !== null &&
        layout.focusbar !== null &&
        layout.playbar.top >= layout.focusbar.bottom &&
        layout.playbar.bottom <= layout.viewport.height &&
        layout.playbar.left >= 0 &&
        layout.playbar.right <= layout.viewport.width,
    };

    mkdirSync(artifactsDir, { recursive: true });
    await page.waitForTimeout(250);
    await page.screenshot({ path: playbarScreenshotPath });

    // auto-next at track end: last queue track wraps to first, then first advances to second.
    // Currently on stub 4 (queue position 2); next moves to the last queue track (stub 0).
    const trackLast = stubTracks[0];
    const trackFirst = stubTracks[1];
    await page.locator('button[aria-label="下一首"]').click();
    await waitForPlaybarTrack(page, { track: trackLast, index: 0 });
    await performDrag(PLAYBAR_TAIL_RATIO);
    await waitForPlaybarTrack(page, { track: trackFirst, index: 1 }, 7000);
    const wrapSnapshot = await readPlaybarSnapshot(page);
    result.autoNext.push({
      from: trackLast.id,
      to: trackFirst.id,
      expectedIndex: 1,
      title: wrapSnapshot.title,
      focusIndex: wrapSnapshot.focusIndex,
      focusbarTitle: wrapSnapshot.focusbarTitle,
      wrapped: true,
      matched:
        wrapSnapshot.title === trackFirst.name &&
        wrapSnapshot.focusIndex === 1 &&
        wrapSnapshot.focusbarTitle === `${trackFirst.name} - 验证歌手`,
    });
    const trackSecond = stubTracks[3];
    await performDrag(PLAYBAR_TAIL_RATIO);
    await waitForPlaybarTrack(page, { track: trackSecond, index: 3 }, 7000);
    const advanceSnapshot = await readPlaybarSnapshot(page);
    result.autoNext.push({
      from: trackFirst.id,
      to: trackSecond.id,
      expectedIndex: 3,
      title: advanceSnapshot.title,
      focusIndex: advanceSnapshot.focusIndex,
      focusbarTitle: advanceSnapshot.focusbarTitle,
      wrapped: false,
      matched:
        advanceSnapshot.title === trackSecond.name &&
        advanceSnapshot.focusIndex === 3 &&
        advanceSnapshot.focusbarTitle === `${trackSecond.name} - 验证歌手`,
    });

    // fixture view must not render the playbar (fixture covers intentionally include broken URLs)
    const mainConsoleErrors = result.consoleErrors.slice();
    await page.goto(`${WEB_URL}?fixture=2000`, { waitUntil: 'commit' });
    await page.locator('.focusbar').waitFor({ state: 'visible', timeout: 20_000 });
    await page.waitForTimeout(300);
    result.fixturePlaybarCount = await page.locator('.playbar').count();
    result.consoleErrors = mainConsoleErrors;

    const first = result.firstPlay;
    result.ok =
      result.initial.title === '未播放' &&
      result.initial.artist === '' &&
      result.initial.prevDisabled === true &&
      result.initial.nextDisabled === true &&
      result.initial.toggleLabel === '播放' &&
      result.initial.currentText === '00:00' &&
      result.initial.durationText === '00:00' &&
      result.initial.slider?.role === 'slider' &&
      result.initial.slider?.label === '播放进度' &&
      result.initial.slider?.min === '0' &&
      result.initial.slider?.max === '0' &&
      result.initial.slider?.now === '0' &&
      result.initial.slider?.tabIndex === '0' &&
      result.initial.cover?.kind === 'empty' &&
      result.initial.cover?.empty === true &&
      result.initial.cover?.text === '♪' &&
      result.initial.audioElements === 0 &&
      first !== null &&
      first.focusMatched === true &&
      first.titleMatchesFocusCard === true &&
      first.requestIds.length === 1 &&
      first.requestIds[0] === startTrack.id &&
      first.snapshot.prevDisabled === false &&
      first.snapshot.nextDisabled === false &&
      first.snapshot.toggleLabel === '暂停' &&
      result.coverLoaded === true &&
      result.navigation.length === navSteps.length &&
      result.navigation.every(
        (entry) =>
          entry.matched &&
          entry.requestIds.length === 1 &&
          entry.requestIds[0] === entry.expected,
      ) &&
      result.pauseResume?.pausedLabel === '播放' &&
      result.pauseResume?.heldWhilePaused === true &&
      result.pauseResume?.resumedLabel === '暂停' &&
      result.pauseResume?.resumedPaused === false &&
      result.hover.length === 2 &&
      result.hover.every((entry) => entry.matched) &&
      result.seekSamples.length === PLAYBAR_DRAG_RATIOS.length &&
      result.seekSamples.every((entry) => entry.matched) &&
      result.seekP95Ms !== null &&
      result.seekP95Ms <= PLAYBAR_SEEK_LIMIT_MS &&
      result.seekMaxMs !== null &&
      result.seekMaxMs <= PLAYBAR_SEEK_LIMIT_MS &&
      result.volumeMute?.matched === true &&
      result.layout?.noOverlap === true &&
      result.autoNext.length === 2 &&
      result.autoNext.every((entry) => entry.matched) &&
      result.autoNext[0]?.wrapped === true &&
      result.fixturePlaybarCount === 0 &&
      result.consoleErrors.length === 0 &&
      existsSync(playbarScreenshotPath);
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
  result.evidenceExists = existsSync(playbarScreenshotPath);
  result.ok = result.ok && result.evidenceExists;
  return result;
}

async function runQueuePanel() {
  const stubTracks = buildPlaybarTracks();
  const result = {
    ok: false,
    scenario: 'queue-panel',
    fpsLimit: QUEUE_PANEL_FPS_LIMIT,
    opened: null,
    initialSync: null,
    fps: null,
    frames: null,
    sampleMs: null,
    queueJump: null,
    cardNextPlay: null,
    queueItemNextPlay: null,
    layout: null,
    unplayableCardNextPlay: null,
    escapeMenuLayering: null,
    escapeClose: null,
    consoleErrors: [],
    evidence: ['artifacts/queue-panel.png'],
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
    const wavUrls = stubTracks.map((_, index) =>
      buildToneWavDataUrl(PLAYBAR_TONES_HZ[index], PLAYBAR_TONE_SECONDS),
    );
    const streamRequests = [];
    await page.setViewportSize({ width: 1280, height: 900 });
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
        body: JSON.stringify({
          url: wavUrls[index],
          expiresAt: Date.now() + 300_000,
          quality: 'high',
        }),
      });
    });

    await page.reload({ waitUntil: 'commit' });
    await page.waitForFunction(
      (expected) => globalThis.document.querySelector('#server-status')?.textContent?.trim() === expected,
      CONNECTED_TEXT,
      { timeout: STATUS_TIMEOUT_MS, polling: 50 },
    );
    await page.waitForFunction(
      (expected) => {
        const wall = globalThis.window.__wallProbe;
        return (
          wall !== undefined &&
          wall.trackCount === expected &&
          wall.cardCount === 120 &&
          wall.coverLoaded >= expected &&
          wall.labelCount > 0
        );
      },
      PLAYBAR_TRACK_COUNT,
      { timeout: 20_000, polling: 100 },
    );
    await page.waitForTimeout(350);
    await installCardPointHelpers(page);

    const startIndex = 1;
    const startPoint = await queueCardPoint(page, startIndex);
    if (startPoint === null) throw new Error('playable card for queue scenario was not clickable');
    await page.mouse.click(startPoint.x, startPoint.y);
    await waitForPlaybarTrack(page, { track: stubTracks[startIndex], index: startIndex });

    await page.locator('button[aria-label="播放队列"]').click();
    await page.waitForSelector('.queue-panel');
    await waitForQueuePanelTrack(page, stubTracks[startIndex]);
    await page.waitForTimeout(120);

    const initial = await readQueuePanelSnapshot(page);
    result.opened = {
      panelOpen: initial.panelOpen,
      expanded: initial.panelExpanded,
      order: initial.order,
      activeTitle: initial.activeTitle,
    };
    result.initialSync = {
      title: initial.playbarTitle,
      focusTitle: initial.focusTitle,
      focusbarTitle: initial.focusbarTitle,
      focusTime: initial.focusTime,
      queueTitle: initial.queueTitle,
      current: initial.playbarCurrent,
      queueCurrent: initial.queueCurrent,
      duration: initial.playbarDuration,
      queueDuration: initial.queueDuration,
      playbarPercent: initial.playbarPercent,
      queuePercent: initial.queuePercent,
      focusPercent: initial.focusPercent,
      matched:
        initial.playbarTitle === initial.focusTitle &&
        initial.playbarTitle === initial.queueTitle &&
        initial.playbarTitle === initial.activeTitle &&
        initial.focusbarTitle === `${initial.focusTitle} - ${initial.focusArtist}` &&
        initial.focusTime === `${initial.playbarCurrent} / ${initial.playbarDuration}` &&
        initial.playbarCurrent === initial.queueCurrent &&
        initial.playbarDuration === initial.queueDuration &&
        Math.abs(initial.playbarPercent - initial.queuePercent) <= 0.2 &&
        Math.abs(initial.playbarPercent - initial.focusPercent) <= 1.1,
    };

    const fpsSample = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const timestamps = [];
          const start = performance.now();
          const tick = (now) => {
            timestamps.push(now);
            if (now - start >= 2000) {
              const elapsed = timestamps[timestamps.length - 1] - timestamps[0];
              resolve({
                frames: timestamps.length,
                elapsedMs: Math.round(elapsed),
                fps: elapsed > 0 ? ((timestamps.length - 1) * 1000) / elapsed : 0,
              });
              return;
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
    );
    result.frames = fpsSample.frames;
    result.sampleMs = fpsSample.elapsedMs;
    result.fps = Math.round(fpsSample.fps * 10) / 10;

    const jumpTarget = stubTracks[4];
    const requestsBeforeJump = streamRequests.length;
    await page
      .locator('.queue-panel button[aria-label="播放：播放条测试 5"]')
      .click();
    await waitForQueuePanelTrack(page, jumpTarget);
    await page.waitForTimeout(80);
    const afterJump = await readQueuePanelSnapshot(page);
    result.queueJump = {
      title: afterJump.playbarTitle,
      queueTitle: afterJump.queueTitle,
      activeTitle: afterJump.activeTitle,
      focusTitle: afterJump.focusTitle,
      focusTime: afterJump.focusTime,
      current: afterJump.playbarCurrent,
      queueCurrent: afterJump.queueCurrent,
      duration: afterJump.playbarDuration,
      queueDuration: afterJump.queueDuration,
      requests: streamRequests.slice(requestsBeforeJump).map((entry) => entry.trackId),
      panelStillOpen: afterJump.panelOpen,
      order: afterJump.order,
      matched:
        afterJump.playbarTitle === jumpTarget.name &&
        afterJump.queueTitle === jumpTarget.name &&
        afterJump.activeTitle === jumpTarget.name &&
        afterJump.focusTitle === jumpTarget.name &&
        afterJump.focusTime === `${afterJump.playbarCurrent} / ${afterJump.playbarDuration}` &&
        afterJump.playbarCurrent === afterJump.queueCurrent &&
        afterJump.playbarDuration === afterJump.queueDuration &&
        afterJump.panelOpen === true &&
        streamRequests.length === requestsBeforeJump + 1 &&
        streamRequests.at(-1)?.trackId === jumpTarget.id,
    };

    const cardTarget = stubTracks[3];
    const cardPoint = await queueCardPoint(page, 3);
    if (cardPoint === null) throw new Error('card for play-next context menu was not clickable');
    await page.mouse.click(cardPoint.x, cardPoint.y, { button: 'right' });
    await page.waitForSelector('.wall-card-menu:not([hidden])');
    const menuTitle = await page.locator('.wall-card-menu__title').textContent();
    await page.locator('.wall-card-menu__action').click();
    const cardOrder = [stubTracks[1].name, stubTracks[4].name, stubTracks[3].name, stubTracks[0].name];
    await page.waitForFunction(
      (expected) =>
        [...document.querySelectorAll('.queue-panel__item-title')]
          .map((element) => element.textContent)
          .join('|') === expected,
      cardOrder.join('|'),
      { timeout: 3000, polling: 50 },
    );
    const afterCard = await readQueuePanelSnapshot(page);
    await page.locator('button[aria-label="下一首"]').click();
    await waitForQueuePanelTrack(page, cardTarget);
    const afterCardNext = await readQueuePanelSnapshot(page);
    result.cardNextPlay = {
      menuTitle,
      menuClosed: (await page.locator('.wall-card-menu:not([hidden])').count()) === 0,
      orderAfterArrange: afterCard.order,
      nextTitle: afterCardNext.playbarTitle,
      nextQueueTitle: afterCardNext.queueTitle,
      nextActiveTitle: afterCardNext.activeTitle,
      nextFocusTitle: afterCardNext.focusTitle,
      matched:
        menuTitle === `${cardTarget.name} · ${cardTarget.artists[0]}` &&
        afterCard.order.join('|') === cardOrder.join('|') &&
        afterCardNext.playbarTitle === cardTarget.name &&
        afterCardNext.queueTitle === cardTarget.name &&
        afterCardNext.activeTitle === cardTarget.name &&
        afterCardNext.focusTitle === cardTarget.name,
    };

    await page
      .locator('.queue-panel button[aria-label="下一首播放：播放条测试 2"]')
      .click();
    const queueOrder = [stubTracks[4].name, stubTracks[3].name, stubTracks[1].name, stubTracks[0].name];
    await page.waitForFunction(
      (expected) =>
        [...document.querySelectorAll('.queue-panel__item-title')]
          .map((element) => element.textContent)
          .join('|') === expected,
      queueOrder.join('|'),
      { timeout: 3000, polling: 50 },
    );
    const afterQueueArrange = await readQueuePanelSnapshot(page);
    await page.locator('button[aria-label="下一首"]').click();
    await waitForQueuePanelTrack(page, stubTracks[1]);
    const afterQueueNext = await readQueuePanelSnapshot(page);
    result.queueItemNextPlay = {
      orderAfterArrange: afterQueueArrange.order,
      nextTitle: afterQueueNext.playbarTitle,
      nextQueueTitle: afterQueueNext.queueTitle,
      nextActiveTitle: afterQueueNext.activeTitle,
      nextFocusTitle: afterQueueNext.focusTitle,
      matched:
        afterQueueArrange.order.join('|') === queueOrder.join('|') &&
        afterQueueNext.playbarTitle === stubTracks[1].name &&
        afterQueueNext.queueTitle === stubTracks[1].name &&
        afterQueueNext.activeTitle === stubTracks[1].name &&
        afterQueueNext.focusTitle === stubTracks[1].name,
    };

    const layout = await readQueuePanelSnapshot(page);
    const overlaps = (a, b) =>
      a !== null && b !== null && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    result.layout = {
      panel: layout.panelRect,
      playbar: layout.playbarRect,
      focusbar: layout.focusRect,
      noOverlap:
        !overlaps(layout.panelRect, layout.playbarRect) &&
        !overlaps(layout.panelRect, layout.focusRect),
    };

    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: queuePanelScreenshotPath });

    const beforeUnplayable = await readQueuePanelSnapshot(page);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(
      (index) => globalThis.window.__wallProbe?.focusIndex === index,
      PLAYBAR_UNPLAYABLE_INDEX,
      { timeout: 2000, polling: 25 },
    );
    const unplayablePoint = await queueCardPoint(page, PLAYBAR_UNPLAYABLE_INDEX);
    if (unplayablePoint === null) throw new Error('unplayable card for queue menu was not clickable');
    await page.mouse.click(unplayablePoint.x, unplayablePoint.y, { button: 'right' });
    await page.waitForSelector('.wall-card-menu:not([hidden])');
    const unplayableAction = page.locator('.wall-card-menu__action');
    const unplayableMenuTitle = await page.locator('.wall-card-menu__title').textContent();
    const unplayableActionEnabled = await unplayableAction.isEnabled();
    await unplayableAction.click();
    await page.waitForFunction(() => {
      const notice = document.querySelector('.wall-notice');
      return (
        notice?.classList.contains('wall-notice--visible') === true &&
        notice.textContent?.includes('该歌曲不可播放') === true
      );
    });
    const afterUnplayable = await readQueuePanelSnapshot(page);
    result.unplayableCardNextPlay = {
      menuTitle: unplayableMenuTitle,
      actionEnabled: unplayableActionEnabled,
      noticeText: afterUnplayable.noticeText,
      noticeVisible: afterUnplayable.noticeVisible,
      menuClosed: !afterUnplayable.menuOpen,
      panelStillOpen: afterUnplayable.panelOpen,
      orderUnchanged: afterUnplayable.order.join('|') === beforeUnplayable.order.join('|'),
      matched:
        unplayableMenuTitle ===
          `${stubTracks[PLAYBAR_UNPLAYABLE_INDEX].name} · ${stubTracks[PLAYBAR_UNPLAYABLE_INDEX].artists[0]}` &&
        unplayableActionEnabled === true &&
        afterUnplayable.noticeText === '该歌曲不可播放' &&
        afterUnplayable.noticeVisible === true &&
        afterUnplayable.menuOpen === false &&
        afterUnplayable.panelOpen === true &&
        afterUnplayable.order.join('|') === beforeUnplayable.order.join('|'),
    };
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(
      (name) => globalThis.window.__wallProbe?.focusTitle === name,
      stubTracks[1].name,
      { timeout: 2000, polling: 25 },
    );

    const returnFocusLabel = await page.evaluate(
      () => document.activeElement?.getAttribute('aria-label') ?? null,
    );
    const layeringPoint = await queueCardPoint(page, 1);
    if (layeringPoint === null) throw new Error('card for Escape layering check was not clickable');
    await page.mouse.click(layeringPoint.x, layeringPoint.y, { button: 'right' });
    await page.waitForSelector('.wall-card-menu:not([hidden])');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => {
      const menu = document.querySelector('.wall-card-menu');
      return menu instanceof HTMLElement && menu.hidden;
    });
    const afterMenuEscape = await readQueuePanelSnapshot(page);
    result.escapeMenuLayering = {
      menuClosed: !afterMenuEscape.menuOpen,
      panelStillOpen: afterMenuEscape.panelOpen,
      returnFocusLabel,
      activeElementLabel: afterMenuEscape.activeElementLabel,
      matched:
        afterMenuEscape.menuOpen === false &&
        afterMenuEscape.panelOpen === true &&
        (returnFocusLabel === null || afterMenuEscape.activeElementLabel === returnFocusLabel),
    };

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.queue-panel') === null);
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('aria-label') === '播放队列',
      null,
      { timeout: 2000, polling: 25 },
    );
    const afterClose = await readQueuePanelSnapshot(page);
    result.escapeClose = {
      panelClosed: !afterClose.panelOpen,
      expanded: afterClose.panelExpanded,
      focusRestored: afterClose.activeElementLabel === '播放队列',
    };

    result.ok =
      result.opened.panelOpen === true &&
      result.opened.expanded === 'true' &&
      result.opened.order.join('|') ===
        [stubTracks[1].name, stubTracks[3].name, stubTracks[4].name, stubTracks[0].name].join('|') &&
      result.opened.activeTitle === stubTracks[1].name &&
      result.initialSync.matched === true &&
      result.fps !== null &&
      result.fps >= QUEUE_PANEL_FPS_LIMIT &&
      result.queueJump.matched === true &&
      result.cardNextPlay.matched === true &&
      result.queueItemNextPlay.matched === true &&
      result.layout.noOverlap === true &&
      result.unplayableCardNextPlay.matched === true &&
      result.escapeMenuLayering.matched === true &&
      result.escapeClose.panelClosed === true &&
      result.escapeClose.expanded === 'false' &&
      result.escapeClose.focusRestored === true &&
      result.consoleErrors.length === 0 &&
      existsSync(queuePanelScreenshotPath);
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
  result.evidenceExists = existsSync(queuePanelScreenshotPath);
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
    playbar: runPlaybar,
    'queue-panel': runQueuePanel,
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
