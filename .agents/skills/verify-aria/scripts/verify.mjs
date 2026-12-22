import { existsSync, mkdirSync } from 'node:fs';
import { copyFile, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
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
  'node .agents/skills/verify-aria/scripts/verify.mjs boot | app --scenario qr-show | app --scenario playlist | app --scenario importing | app --scenario click-to-sound | app --scenario playbar | app --scenario modes-quality | app --scenario focus-animation';
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZcAAAAASUVORK5CYII=';
const IMPORT_FPS_LIMIT = 55;
const playlistScreenshotPath = join(artifactsDir, 'playlist-import.png');
const importingScreenshotPath = join(artifactsDir, 'importing.png');
const clickToSoundScreenshotPath = join(artifactsDir, 'click-to-sound.png');
const clickToSoundUnplayablePath = join(artifactsDir, 'click-to-sound-unplayable.png');
const CLICK_TO_SOUND_LIMIT_MS = 2000;
const CLICK_TO_SOUND_UNPLAYABLE_INDEX = 11;
const focusAnimationScreenshotPath = join(artifactsDir, 'focus-animation.png');
const FOCUS_ANIMATION_LIMIT_MS = 600;
const FOCUS_ANIMATION_FPS_LIMIT = 55;
const playbarScreenshotPath = join(artifactsDir, 'playbar.png');
const PLAYBAR_SEEK_LIMIT_MS = 200;
const PLAYBAR_UNPLAYABLE_INDEX = 2;
const PLAYBAR_TRACK_COUNT = 5;
const PLAYBAR_TONE_SECONDS = 12;
const PLAYBAR_TONES_HZ = [330, 392, 440, 494, 523];
const PLAYBAR_DRAG_RATIOS = [0.55, 0.35, 0.7, 0.25, 0.6];
const PLAYBAR_TAIL_RATIO = 0.95;
const modesQualityScreenshotPath = join(artifactsDir, 'modes-quality.png');
const MODES_QUALITY_TRACK_COUNT = 4;
const MODES_QUALITY_TONE_SECONDS = 8;
const MODES_QUALITY_GAP_LIMIT_MS = 1000;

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

async function showUnplayableCards(page) {
  const checkbox = page.locator('input[type="checkbox"][aria-label="隐藏不可播放歌曲"]');
  await checkbox.waitFor({ state: 'visible', timeout: 10_000 });
  if (await checkbox.isChecked()) await checkbox.uncheck();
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
  if (url.includes('/api/cover') && (text.includes('400') || text.includes('502'))) return true;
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
    await showUnplayableCards(page);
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

    // Ten playable cards in the first two columns stay mutually visible while
    // the wall turns; card 10 sits alone in a third, off-axis column.
    const preferred = [4, 1, 3, 0, 2, 5, 7, 9, 6, 8];
    const clicked = [];
    let playableChroma = null;
    for (let round = 0; round < 10; round += 1) {
      const clickedIndices = new Set(clicked.map((entry) => entry.index));
      let chosen = null;
      for (let attempt = 0; attempt < 20 && chosen === null; attempt += 1) {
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
        if (chosen === null && attempt % 3 === 2) {
          await page.evaluate(() => {
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          });
          const focusBefore = await page.evaluate(
            () => globalThis.window.__wallProbe?.focusIndex ?? null,
          );
          await page.keyboard.press('ArrowRight');
          await page.waitForFunction(
            (before) => globalThis.window.__wallProbe?.focusIndex !== before,
            focusBefore,
            { timeout: 1000, polling: 25 },
          );
          await page.waitForFunction(
            () => {
              const wall = globalThis.window.__wallProbe;
              return (
                wall !== undefined &&
                wall.transitioning === false &&
                wall.transitionProgress === 1
              );
            },
            null,
            { timeout: 2000, polling: 25 },
          );
        } else if (chosen === null) {
          await page.waitForTimeout(80);
        }
      }
      if (chosen === null) {
        const diagnostic = await page.evaluate((clickedIndices) => {
          const wall = globalThis.window.__wallProbe;
          return {
            clickedIndices,
            focusIndex: wall?.focusIndex ?? null,
            angle: wall?.angle ?? null,
            transitioning: wall?.transitioning ?? null,
            labels: [...document.querySelectorAll('.wall-card-label')].map((node) => {
              const rect = node.getBoundingClientRect();
              return {
                index: Number(node.dataset.index),
                display: node.style.display,
                rect: [rect.left, rect.top, rect.right, rect.bottom].map((value) => Math.round(value)),
              };
            }),
          };
        }, [...clickedIndices]);
        throw new Error(
          `no clickable playable card for click ${round + 1}: ${JSON.stringify(diagnostic)}`,
        );
      }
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
      await page.waitForFunction(
        () => {
          const wall = globalThis.window.__wallProbe;
          return (
            wall !== undefined &&
            wall.transitioning === false &&
            wall.transitionProgress === 1 &&
            wall.focusOutlined === true
          );
        },
        null,
        { timeout: 2000, polling: 25 },
      );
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
          entry.requestIds.length <= 2 &&
          new Set(entry.requestIds).size === entry.requestIds.length &&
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
    const bottomDock = document.querySelector('.bottom-dock');
    const timeline = document.querySelector('.playbar__timeline');
    const focusbar = document.querySelector('.focusbar');
    const dockStyle =
      bottomDock instanceof HTMLElement ? globalThis.getComputedStyle(bottomDock) : null;
    const regionStyle =
      region instanceof HTMLElement ? globalThis.getComputedStyle(region) : null;
    const timelineStyle =
      timeline instanceof HTMLElement ? globalThis.getComputedStyle(timeline) : null;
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
      dockVisible: bottomDock instanceof HTMLElement ? bottomDock.dataset.visible ?? null : null,
      dockOpacity: dockStyle?.opacity ?? null,
      playbarPointerEvents: regionStyle?.pointerEvents ?? null,
      timelineOpacity: timelineStyle?.opacity ?? null,
      timelinePointerEvents: timelineStyle?.pointerEvents ?? null,
      timelineActive:
        region instanceof HTMLElement &&
        region.classList.contains('playbar--timeline-active'),
      playbarProgressCount: document.querySelectorAll('.playbar__progress').length,
      focusbarProgressCount: document.querySelectorAll('.focusbar__progress').length,
      progressControlCount: document.querySelectorAll(
        '[role="progressbar"], [role="slider"][aria-label="播放进度"], .playbar__progress',
      ).length,
      focusIndex: probe?.focusIndex ?? null,
      focusProbeTitle: probe?.focusTitle ?? null,
      focusOutlined: probe?.focusOutlined ?? false,
      transitioning: probe?.transitioning ?? false,
      roamPhase: probe?.roamPhase ?? 'idle',
      roamTargetIndex: probe?.roamTargetIndex ?? null,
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

async function waitForPlaybarTimeline(page, visible, timeout = 1500) {
  await page.waitForFunction(
    (expected) => {
      const timeline = document.querySelector('.playbar__timeline');
      if (!(timeline instanceof HTMLElement)) return false;
      const style = globalThis.getComputedStyle(timeline);
      const opacity = Number.parseFloat(style.opacity);
      return expected
        ? opacity === 1 && style.pointerEvents === 'auto'
        : opacity === 0 && style.pointerEvents === 'none';
    },
    visible,
    { timeout, polling: 20 },
  );
}

async function waitForBottomDock(page, visible, timeout = 1500) {
  await page.waitForFunction(
    (expected) => {
      const dock = document.querySelector('.bottom-dock');
      const playbar = document.querySelector('.playbar');
      if (!(dock instanceof HTMLElement) || !(playbar instanceof HTMLElement)) return false;
      const opacity = Number.parseFloat(globalThis.getComputedStyle(dock).opacity);
      const pointerEvents = globalThis.getComputedStyle(playbar).pointerEvents;
      return expected
        ? opacity === 1 && pointerEvents === 'auto'
        : dock.dataset.visible === 'false' && opacity === 0 && pointerEvents === 'none';
    },
    visible,
    { timeout, polling: 20 },
  );
}

async function revealBottomDock(page) {
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('viewport missing');
  await page.mouse.move(viewport.width / 2, viewport.height - 6);
  await waitForBottomDock(page, true);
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
    bottomDock: null,
    timelineVisibility: null,
    progressControls: null,
    seekSamples: [],
    seekP95Ms: null,
    seekMaxMs: null,
    volumeMute: null,
    keyboardIsolation: null,
    autoNext: [],
    roamWhilePlaying: null,
    retryAfterRoam: null,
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
    let failOnceTrackId = null;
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
      let requestedQuality = 'high';
      try {
        const payload = request.postDataJSON();
        if (payload?.quality === 'standard') requestedQuality = 'standard';
      } catch {
        // Empty or malformed request bodies use the default quality.
      }
      streamRequests.push({ trackId, at: Date.now(), quality: requestedQuality });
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
      if (failOnceTrackId === trackId) {
        failOnceTrackId = null;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ error: { kind: 'other', message: 'stub stream failure' } }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          url: wavUrls[index],
          expiresAt: Date.now() + 300_000,
          quality: requestedQuality,
        }),
      });
    });

    await page.reload({ waitUntil: 'commit' });
    await page.waitForFunction(
      (expected) => globalThis.document.querySelector('#server-status')?.textContent?.trim() === expected,
      CONNECTED_TEXT,
      { timeout: STATUS_TIMEOUT_MS, polling: 50 },
    );
    await showUnplayableCards(page);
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

    const startTrack = stubTracks[0];
    const startIndex = 0;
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
    result.progressControls = {
      playbar: firstSnapshot.playbarProgressCount,
      focusbar: firstSnapshot.focusbarProgressCount,
      total: firstSnapshot.progressControlCount,
    };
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
    await revealBottomDock(page);
    const revealedDock = await readPlaybarSnapshot(page);
    result.bottomDock = {
      hidden: {
        visible: firstSnapshot.dockVisible,
        opacity: firstSnapshot.dockOpacity,
        playbarPointerEvents: firstSnapshot.playbarPointerEvents,
        timelineOpacity: firstSnapshot.timelineOpacity,
      },
      revealed: {
        visible: revealedDock.dockVisible,
        opacity: revealedDock.dockOpacity,
        playbarPointerEvents: revealedDock.playbarPointerEvents,
        timelineOpacity: revealedDock.timelineOpacity,
      },
      left: null,
      focused: null,
    };

    // prev / next navigation including wrap-around and skipping the unplayable track.
    // Queue rotated at the clicked track (stub index 0): [0, 1, 3, 4].
    const navSteps = [
      { button: '下一首', track: stubTracks[1], index: 1 },
      { button: '下一首', track: stubTracks[3], index: 3 },
      { button: '下一首', track: stubTracks[4], index: 4 },
      { button: '下一首', track: stubTracks[0], index: 0 },
      { button: '上一首', track: stubTracks[4], index: 4 },
      { button: '上一首', track: stubTracks[3], index: 3 },
      { button: '下一首', track: stubTracks[4], index: 4 },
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

    // The timeline is hidden at rest, appears when the playbar is hovered,
    // disappears after leaving it, and stays visible while focused by keyboard.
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
    await page.mouse.move(960, 400);
    await waitForPlaybarTimeline(page, false);
    await waitForBottomDock(page, false);
    const hiddenTimeline = await readPlaybarSnapshot(page);
    const playbarRect = await page.locator('.playbar').boundingBox();
    if (playbarRect === null) throw new Error('playbar box missing');
    await revealBottomDock(page);
    await page.mouse.move(
      playbarRect.x + playbarRect.width / 2,
      playbarRect.y + 22,
    );
    await waitForPlaybarTimeline(page, true);
    const hoveredTimeline = await readPlaybarSnapshot(page);

    // hover time over the progress bar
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
    await page.mouse.move(960, 400);
    await waitForPlaybarTimeline(page, false);
    await waitForBottomDock(page, false);
    const leftTimeline = await readPlaybarSnapshot(page);
    result.bottomDock.left = {
      visible: leftTimeline.dockVisible,
      opacity: leftTimeline.dockOpacity,
      playbarPointerEvents: leftTimeline.playbarPointerEvents,
      timelineOpacity: leftTimeline.timelineOpacity,
    };
    result.timelineVisibility = {
      hidden: {
        opacity: hiddenTimeline.timelineOpacity,
        pointerEvents: hiddenTimeline.timelinePointerEvents,
      },
      hovered: {
        opacity: hoveredTimeline.timelineOpacity,
        pointerEvents: hoveredTimeline.timelinePointerEvents,
      },
      left: {
        opacity: leftTimeline.timelineOpacity,
        pointerEvents: leftTimeline.timelinePointerEvents,
      },
      focused: null,
    };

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
      await revealBottomDock(page);
      await page.mouse.move(
        playbarRect.x + playbarRect.width / 2,
        playbarRect.y + 22,
      );
      await waitForPlaybarTimeline(page, true);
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
          timelineOpacity: globalThis.getComputedStyle(
            document.querySelector('.playbar__timeline'),
          ).opacity,
          timelinePointerEvents: globalThis.getComputedStyle(
            document.querySelector('.playbar__timeline'),
          ).pointerEvents,
          timelineActive: document
            .querySelector('.playbar')
            ?.classList.contains('playbar--timeline-active'),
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
        Number.parseFloat(during.timelineOpacity) >= 0.99 &&
        during.timelinePointerEvents === 'auto' &&
        during.timelineActive === true &&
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

    // Arrow keys belong to the focused control or open dialog instead of
    // leaking through to global wall navigation.
    const beforeVolumeKey = await readPlaybarSnapshot(page);
    await page.locator('input.playbar__volume').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(
      () => {
        const audio = document.querySelector('audio[data-mfr-audio]');
        const input = document.querySelector('input.playbar__volume');
        return (
          audio instanceof HTMLAudioElement &&
          Math.abs(audio.volume - 0.41) < 0.006 &&
          input instanceof HTMLInputElement &&
          input.value === '41'
        );
      },
      null,
      { timeout: 1000, polling: 20 },
    );
    const afterVolumeKey = await readPlaybarSnapshot(page);

    const beforeProgressKey = await readPlaybarSnapshot(page);
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.mouse.move(960, 400);
    await waitForPlaybarTimeline(page, false);
    await waitForBottomDock(page, false);
    let progressFocused = false;
    for (let step = 0; step < 40 && !progressFocused; step += 1) {
      await page.keyboard.press('Tab');
      progressFocused = await page.evaluate(
        () => document.activeElement?.classList.contains('playbar__progress') === true,
      );
    }
    if (!progressFocused) throw new Error('keyboard navigation did not reach the progress slider');
    await waitForPlaybarTimeline(page, true);
    await waitForBottomDock(page, true);
    const focusedTimeline = await readPlaybarSnapshot(page);
    result.bottomDock.focused = {
      visible: focusedTimeline.dockVisible,
      opacity: focusedTimeline.dockOpacity,
      playbarPointerEvents: focusedTimeline.playbarPointerEvents,
      timelineOpacity: focusedTimeline.timelineOpacity,
    };
    result.timelineVisibility.focused = {
      opacity: focusedTimeline.timelineOpacity,
      pointerEvents: focusedTimeline.timelinePointerEvents,
    };
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(
      (beforeTime) => {
        const audio = document.querySelector('audio[data-mfr-audio]');
        return audio instanceof HTMLAudioElement && audio.currentTime < beforeTime - 2;
      },
      beforeProgressKey.audio?.currentTime ?? 0,
      { timeout: 1000, polling: 20 },
    );
    const afterProgressKey = await readPlaybarSnapshot(page);

    const beforeDialogKey = await readPlaybarSnapshot(page);
    await page.locator('.account-entry').click();
    await page.locator('.account-page').waitFor({ state: 'visible', timeout: 1000 });
    await page.waitForFunction(
      () => document.activeElement?.classList.contains('account-page__close') === true,
      null,
      { timeout: 1000, polling: 20 },
    );
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(60);
    const afterDialogKey = await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      return {
        focusIndex: wall?.focusIndex ?? null,
        transitioning: wall?.transitioning ?? true,
        closeFocused: document.activeElement?.classList.contains('account-page__close') === true,
      };
    });
    await page.keyboard.press('Escape');
    await page.locator('.account-page').waitFor({ state: 'detached', timeout: 1000 });

    result.keyboardIsolation = {
      focusBefore: beforeVolumeKey.focusIndex,
      focusAfterVolume: afterVolumeKey.focusIndex,
      focusAfterProgress: afterProgressKey.focusIndex,
      focusAfterDialog: afterDialogKey.focusIndex,
      transitioningBeforeVolume: beforeVolumeKey.transitioning,
      transitioningAfterVolume: afterVolumeKey.transitioning,
      transitioningAfterProgress: afterProgressKey.transitioning,
      transitioningAfterDialog: afterDialogKey.transitioning,
      volumeAction:
        afterVolumeKey.volumeValue === '41' &&
        typeof afterVolumeKey.audio?.volume === 'number' &&
        Math.abs(afterVolumeKey.audio.volume - 0.41) < 0.006,
      volumeWallUntouched:
        afterVolumeKey.focusIndex === beforeVolumeKey.focusIndex &&
        beforeVolumeKey.transitioning === false &&
        afterVolumeKey.transitioning === false,
      progressAction:
        typeof beforeProgressKey.audio?.currentTime === 'number' &&
        typeof afterProgressKey.audio?.currentTime === 'number' &&
        afterProgressKey.audio.currentTime < beforeProgressKey.audio.currentTime - 2,
      progressWallUntouched:
        afterProgressKey.focusIndex === beforeProgressKey.focusIndex &&
        beforeProgressKey.transitioning === false &&
        afterProgressKey.transitioning === false,
      dialogFocused: afterDialogKey.closeFocused,
      dialogWallUntouched:
        afterDialogKey.focusIndex === beforeDialogKey.focusIndex &&
        beforeDialogKey.transitioning === false &&
        afterDialogKey.transitioning === false,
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
    await revealBottomDock(page);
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

    // While audio keeps playing, a wall drag settles on the nearest card and is not
    // pulled back to the playing track by subsequent timeline updates.
    const beforeRoam = await readPlaybarSnapshot(page);
    const probeState = async () =>
      await page.evaluate(() => {
        const wall = globalThis.window.__wallProbe;
        return {
          angle: wall?.angle ?? null,
          focusIndex: wall?.focusIndex ?? null,
          roamPhase: wall?.roamPhase ?? null,
          roamTargetIndex: wall?.roamTargetIndex ?? null,
          transitioning: wall?.transitioning ?? null,
        };
      });
    const beforeRoamProbe = await probeState();
    await page.mouse.move(960, 400);
    await page.mouse.down();
    for (let step = 1; step <= 6; step += 1) {
      await page.mouse.move(960 - step * 60, 400);
      await page.waitForTimeout(16);
    }
    const duringRoamProbe = await probeState();
    await page.mouse.up();
    const releasedRoamProbe = await probeState();
    await page.waitForFunction(
      (beforeIndex) => {
        const wall = globalThis.window.__wallProbe;
        return (
          wall !== undefined &&
          wall.focusIndex !== beforeIndex &&
          wall.roamPhase === 'idle' &&
          wall.transitioning === false &&
          wall.transitionProgress === 1 &&
          wall.focusOutlined === false &&
          wall.focusVisible === true
        );
      },
      beforeRoam.focusIndex,
      { timeout: 6000, polling: 25 },
    );
    const settledRoam = await readPlaybarSnapshot(page);
    const settledRoamProbe = await probeState();
    await page.waitForTimeout(900);
    const laterRoam = await readPlaybarSnapshot(page);
    result.roamWhilePlaying = {
      beforeIndex: beforeRoam.focusIndex,
      settledIndex: settledRoam.focusIndex,
      laterIndex: laterRoam.focusIndex,
      beforeAngle: beforeRoamProbe.angle,
      duringAngle: duringRoamProbe.angle,
      releasedPhase: releasedRoamProbe.roamPhase,
      settledAngle: settledRoamProbe.angle,
      settledTargetIndex: settledRoamProbe.roamTargetIndex,
      settledPhase: settledRoamProbe.roamPhase,
      settledFocusOutlined: settledRoam.focusOutlined,
      settledFocusbarTitle: settledRoam.focusbarTitle,
      playingTitle: laterRoam.title,
      timelineAdvancedMs:
        laterRoam.audio !== null && beforeRoam.audio !== null
          ? Math.round((laterRoam.audio.currentTime - beforeRoam.audio.currentTime) * 1000)
          : null,
      stayedOnRoamFocus:
        settledRoam.focusIndex !== beforeRoam.focusIndex &&
        laterRoam.focusIndex === settledRoam.focusIndex,
      stillPlaying: laterRoam.audio !== null && laterRoam.audio.paused === false,
    };

    // A failed load can be retried with the same track id while its magnetic
    // settle is still targeting another column.
    const retryTrack = stubTracks[4];
    const retryIndex = 4;
    // Use a fresh quality key so the retry-track request is not satisfied from
    // the auto/high cache populated during navigation.
    await revealBottomDock(page);
    await page.locator('select.playbar__quality').selectOption('standard');
    await page.waitForFunction(
      (expectedTitle) => {
        const audio = document.querySelector('audio[data-mfr-audio]');
        const select = document.querySelector('select.playbar__quality');
        return (
          audio instanceof HTMLAudioElement &&
          audio.paused === false &&
          audio.currentTime > 0.02 &&
          select instanceof HTMLSelectElement &&
          select.value === 'standard' &&
          document.querySelector('.playbar__title')?.textContent === expectedTitle
        );
      },
      stubTracks[3].name,
      { timeout: 6000, polling: 25 },
    );
    const requestsBeforeRetry = streamRequests.length;
    failOnceTrackId = retryTrack.id;
    await page.locator('button[aria-label="下一首"]').click();
    try {
      await page.waitForFunction(
        (expectedIndex) => {
          const wall = globalThis.window.__wallProbe;
          const notice = document.querySelector('.wall-notice');
          const toggle = document.querySelector('.playbar__btn--primary');
          return (
            wall !== undefined &&
            wall.focusIndex === expectedIndex &&
            wall.transitioning === false &&
            wall.transitionProgress === 1 &&
            wall.focusVisible === true &&
            notice?.textContent === '取流失败，请稍后重试' &&
            toggle?.getAttribute('aria-label') === '播放'
          );
        },
        retryIndex,
        { timeout: 6000, polling: 25 },
      );
    } catch (error) {
      const diagnostic = await page.evaluate((requests) => {
        const wall = globalThis.window.__wallProbe;
        const toggle = document.querySelector('.playbar__btn--primary');
        return {
          focusIndex: wall?.focusIndex ?? null,
          transitioning: wall?.transitioning ?? null,
          transitionProgress: wall?.transitionProgress ?? null,
          focusVisible: wall?.focusVisible ?? null,
          notice: document.querySelector('.wall-notice')?.textContent ?? null,
          toggleLabel: toggle?.getAttribute('aria-label') ?? null,
          title: document.querySelector('.playbar__title')?.textContent ?? null,
          audioPaused: document.querySelector('audio[data-mfr-audio]')?.paused ?? null,
          requests,
        };
      }, streamRequests.slice(requestsBeforeRetry));
      throw new Error(
        `retry track did not enter failed state: ${JSON.stringify(diagnostic)} (${error instanceof Error ? error.message : String(error)})`,
      );
    }
    const failedRetry = await readPlaybarSnapshot(page);
    await page.mouse.move(960, 400);
    await page.mouse.down();
    for (let step = 1; step <= 6; step += 1) {
      await page.mouse.move(960 - step * 60, 400);
      await page.waitForTimeout(16);
    }
    await page.mouse.up();
    await page.waitForFunction(
      (failedIndex) => {
        const wall = globalThis.window.__wallProbe;
        return (
          wall !== undefined &&
          wall.focusIndex === failedIndex &&
          wall.roamPhase === 'settling' &&
          wall.roamTargetIndex !== null &&
          wall.roamTargetIndex !== failedIndex &&
          wall.focusOutlined === false &&
          wall.transitioning === false &&
          wall.transitionProgress === 1
        );
      },
      retryIndex,
      { timeout: 1500, polling: 5 },
    );
    const roamedAfterFailure = await readPlaybarSnapshot(page);
    try {
      await revealBottomDock(page);
      await page.locator('button[aria-label="播放"]').click();
      await page.waitForFunction(
        ({ expectedIndex, expectedTitle }) => {
          const wall = globalThis.window.__wallProbe;
          const audio = document.querySelector('audio[data-mfr-audio]');
          const toggle = document.querySelector('.playbar__btn--primary');
          return (
            wall !== undefined &&
            wall.focusIndex === expectedIndex &&
            wall.focusOutlined === true &&
            wall.transitioning === false &&
            wall.transitionProgress === 1 &&
            wall.roamPhase === 'idle' &&
            wall.roamTargetIndex === null &&
            wall.focusVisible === true &&
            audio instanceof HTMLAudioElement &&
            audio.paused === false &&
            audio.currentTime > 0.02 &&
            toggle?.getAttribute('aria-label') === '暂停' &&
            document.querySelector('.playbar__title')?.textContent === expectedTitle
          );
        },
        { expectedIndex: retryIndex, expectedTitle: retryTrack.name },
        { timeout: 6000, polling: 25 },
      );
    } catch (error) {
      const diagnostic = await page.evaluate((requests) => {
        const wall = globalThis.window.__wallProbe;
        const audio = document.querySelector('audio[data-mfr-audio]');
        const toggle = document.querySelector('.playbar__btn--primary');
        return {
          wall: {
            focusIndex: wall?.focusIndex ?? null,
            focusOutlined: wall?.focusOutlined ?? false,
            transitioning: wall?.transitioning ?? null,
            transitionProgress: wall?.transitionProgress ?? null,
            roamPhase: wall?.roamPhase ?? null,
            roamTargetIndex: wall?.roamTargetIndex ?? null,
            focusVisible: wall?.focusVisible ?? false,
          },
          audio:
            audio instanceof HTMLAudioElement
              ? {
                  paused: audio.paused,
                  currentTime: audio.currentTime,
                  readyState: audio.readyState,
                  src: audio.currentSrc,
                }
              : null,
          toggleLabel: toggle?.getAttribute('aria-label') ?? null,
          title: document.querySelector('.playbar__title')?.textContent ?? null,
          notice: document.querySelector('.wall-notice')?.textContent ?? null,
          requests,
        };
      }, streamRequests.slice(requestsBeforeRetry));
      throw new Error(
        `retry after roam did not restore playback: ${JSON.stringify(diagnostic)} (${error instanceof Error ? error.message : String(error)})`,
      );
    }
    const retriedAfterRoam = await readPlaybarSnapshot(page);
    result.retryAfterRoam = {
      trackId: retryTrack.id,
      failedFocusIndex: failedRetry.focusIndex,
      failedToggleLabel: failedRetry.toggleLabel,
      settlingTargetIndex: roamedAfterFailure.roamTargetIndex,
      restoredIndex: retriedAfterRoam.focusIndex,
      restoredTitle: retriedAfterRoam.title,
      requestIds: streamRequests.slice(requestsBeforeRetry).map((entry) => entry.trackId),
      focusRestored:
        failedRetry.focusIndex === retryIndex &&
        roamedAfterFailure.roamPhase === 'settling' &&
        roamedAfterFailure.focusOutlined === false &&
        roamedAfterFailure.roamTargetIndex !== null &&
        roamedAfterFailure.roamTargetIndex !== retryIndex &&
        retriedAfterRoam.focusIndex === retryIndex &&
        retriedAfterRoam.focusProbeTitle === retryTrack.name &&
        retriedAfterRoam.focusOutlined === true &&
        retriedAfterRoam.roamPhase === 'idle',
      playingAfterRetry:
        retriedAfterRoam.audio !== null &&
        retriedAfterRoam.audio.paused === false &&
        retriedAfterRoam.audio.currentTime > 0.02,
    };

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
      result.initial.prevDisabled === false &&
      result.initial.nextDisabled === false &&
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
      result.initial.timelineOpacity === '0' &&
      result.initial.timelinePointerEvents === 'none' &&
      result.initial.dockVisible === 'false' &&
      result.initial.dockOpacity === '0' &&
      result.initial.playbarPointerEvents === 'none' &&
      first !== null &&
      first.focusMatched === true &&
      first.titleMatchesFocusCard === true &&
      first.requestIds.length === 1 &&
      first.requestIds[0] === startTrack.id &&
      first.snapshot.prevDisabled === false &&
      first.snapshot.nextDisabled === false &&
      first.snapshot.toggleLabel === '暂停' &&
      first.snapshot.timelineOpacity === '0' &&
      first.snapshot.timelinePointerEvents === 'none' &&
      result.bottomDock?.hidden.visible === 'false' &&
      result.bottomDock?.hidden.opacity === '0' &&
      result.bottomDock?.hidden.playbarPointerEvents === 'none' &&
      result.bottomDock?.hidden.timelineOpacity === '0' &&
      result.bottomDock?.revealed.visible === 'true' &&
      result.bottomDock?.revealed.opacity === '1' &&
      result.bottomDock?.revealed.playbarPointerEvents === 'auto' &&
      result.bottomDock?.revealed.timelineOpacity === '0' &&
      result.bottomDock?.left.visible === 'false' &&
      result.bottomDock?.left.opacity === '0' &&
      result.bottomDock?.left.playbarPointerEvents === 'none' &&
      result.bottomDock?.left.timelineOpacity === '0' &&
      result.bottomDock?.focused.visible === 'false' &&
      result.bottomDock?.focused.opacity === '1' &&
      result.bottomDock?.focused.playbarPointerEvents === 'auto' &&
      result.bottomDock?.focused.timelineOpacity === '1' &&
      result.progressControls?.playbar === 1 &&
      result.progressControls?.focusbar === 0 &&
      result.progressControls?.total === 1 &&
      result.coverLoaded === true &&
      result.navigation.length === navSteps.length &&
      result.navigation.every(
        (entry) =>
          entry.matched &&
          entry.requestIds.length <= 1 &&
          entry.requestIds.every((trackId) => trackId === entry.expected),
      ) &&
      result.pauseResume?.pausedLabel === '播放' &&
      result.pauseResume?.heldWhilePaused === true &&
      result.pauseResume?.resumedLabel === '暂停' &&
      result.pauseResume?.resumedPaused === false &&
      result.hover.length === 2 &&
      result.hover.every((entry) => entry.matched) &&
      result.timelineVisibility?.hidden.opacity === '0' &&
      result.timelineVisibility?.hidden.pointerEvents === 'none' &&
      result.timelineVisibility?.hovered.opacity === '1' &&
      result.timelineVisibility?.hovered.pointerEvents === 'auto' &&
      result.timelineVisibility?.left.opacity === '0' &&
      result.timelineVisibility?.left.pointerEvents === 'none' &&
      result.timelineVisibility?.focused.opacity === '1' &&
      result.timelineVisibility?.focused.pointerEvents === 'auto' &&
      result.seekSamples.length === PLAYBAR_DRAG_RATIOS.length &&
      result.seekSamples.every((entry) => entry.matched) &&
      result.seekP95Ms !== null &&
      result.seekP95Ms <= PLAYBAR_SEEK_LIMIT_MS &&
      result.seekMaxMs !== null &&
      result.seekMaxMs <= PLAYBAR_SEEK_LIMIT_MS &&
      result.volumeMute?.matched === true &&
      result.keyboardIsolation?.volumeAction === true &&
      result.keyboardIsolation?.volumeWallUntouched === true &&
      result.keyboardIsolation?.progressAction === true &&
      result.keyboardIsolation?.progressWallUntouched === true &&
      result.keyboardIsolation?.dialogFocused === true &&
      result.keyboardIsolation?.dialogWallUntouched === true &&
      result.layout?.noOverlap === true &&
      result.autoNext.length === 2 &&
      result.autoNext.every((entry) => entry.matched) &&
      result.autoNext[0]?.wrapped === true &&
      result.roamWhilePlaying?.stayedOnRoamFocus === true &&
      result.roamWhilePlaying?.stillPlaying === true &&
      result.roamWhilePlaying?.settledFocusOutlined === false &&
      result.roamWhilePlaying?.timelineAdvancedMs !== null &&
      result.roamWhilePlaying.timelineAdvancedMs >= 500 &&
      result.retryAfterRoam?.focusRestored === true &&
      result.retryAfterRoam?.playingAfterRetry === true &&
      result.retryAfterRoam?.requestIds.length === 2 &&
      result.retryAfterRoam.requestIds.every((trackId) => trackId === retryTrack.id) &&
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

function buildModesQualityTracks() {
  const colors = ['#ff6a00', '#22c55e', '#06b6d4', '#8b5cf6'];
  return Array.from({ length: MODES_QUALITY_TRACK_COUNT }, (_, index) => ({
    id: `qq:mq-${index}`,
    provider: 'qq',
    remoteId: `mq-${index}`,
    name: `模式音质测试 ${index + 1}`,
    artists: ['验证歌手'],
    album: '模式音质专辑',
    coverUrl: buildStubCoverDataUrl(colors[index]),
    durationMs: MODES_QUALITY_TONE_SECONDS * 1000,
    playable: true,
    playlistIds: ['qq:pl-mq'],
    order: index,
    playlistOrders: { 'qq:pl-mq': index },
  }));
}

async function seekPlaybarToRatio(page, ratio) {
  await revealBottomDock(page);
  const box = await page.locator('.playbar__progress').boundingBox();
  if (box === null) throw new Error('playbar progress is not visible');
  const x = box.x + box.width * ratio;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
}

async function runModesQuality() {
  const stubTracks = buildModesQualityTracks();
  const result = {
    ok: false,
    scenario: 'modes-quality',
    gapLimitMs: MODES_QUALITY_GAP_LIMIT_MS,
    expiry: null,
    listAutoNext: null,
    singleLoop: null,
    shuffle: null,
    qualityDowngrade: null,
    consoleErrors: [],
    evidence: ['artifacts/modes-quality.png'],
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
    await page.addInitScript(() => {
      Math.random = () => 0;
    });

    const wavBodies = stubTracks.map((_, index) => {
      const dataUrl = buildToneWavDataUrl(
        PLAYBAR_TONES_HZ[index],
        MODES_QUALITY_TONE_SECONDS,
      );
      return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
    });
    const streamRequests = [];
    const streamAttempts = new Map();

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
      let quality = 'auto';
      try {
        const body = request.postDataJSON();
        if (body !== null && typeof body === 'object' && typeof body.quality === 'string') {
          quality = body.quality;
        }
      } catch {
        quality = 'auto';
      }
      const index = trackId === null ? -1 : stubTracks.findIndex((track) => track.id === trackId);
      const attempt = (streamAttempts.get(trackId) ?? 0) + 1;
      streamAttempts.set(trackId, attempt);
      streamRequests.push({ trackId, quality, attempt, at: Date.now() });
      if (index < 0) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'trackNotFound' }),
        });
        return;
      }
      const resolved = quality === 'standard' ? 'standard' : 'high';
      const expiresAt =
        trackId === stubTracks[1].id && attempt === 1
          ? Date.now() + 1_500
          : Date.now() + 300_000;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          url: new URL(
            `/__media/${index}.wav?quality=${resolved}&n=${attempt}`,
            WEB_URL,
          ).toString(),
          expiresAt,
          quality: resolved,
        }),
      });
    });
    await page.route('**/__media/*.wav*', async (route) => {
      const url = new URL(route.request().url());
      const match = /^\/__media\/(\d+)\.wav$/.exec(url.pathname);
      const index = match === null ? -1 : Number(match[1]);
      const body = index >= 0 ? wavBodies[index] : undefined;
      if (body === undefined) {
        await route.fulfill({ status: 404, body: '' });
        return;
      }
      const range = route.request().headers().range;
      if (range !== undefined) {
        const rangeMatch = /^bytes=(\d+)-(\d*)$/.exec(range);
        const start = rangeMatch === null ? 0 : Math.min(body.length, Number(rangeMatch[1]));
        const requestedEnd = rangeMatch?.[2] === '' ? body.length - 1 : Number(rangeMatch?.[2]);
        const end = Math.max(start, Math.min(body.length - 1, Number.isFinite(requestedEnd) ? requestedEnd : body.length - 1));
        await route.fulfill({
          status: 206,
          contentType: 'audio/wav',
          headers: {
            'accept-ranges': 'bytes',
            'content-range': `bytes ${start}-${end}/${body.length}`,
            'content-length': String(end - start + 1),
          },
          body: body.subarray(start, end + 1),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'audio/wav',
        headers: {
          'accept-ranges': 'bytes',
          'content-length': String(body.length),
        },
        body,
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
      MODES_QUALITY_TRACK_COUNT,
      { timeout: 20_000, polling: 100 },
    );
    await page.waitForTimeout(400);
    await page.evaluate(() => globalThis.window.__wallProbe?.setFocus(1));
    await page.waitForFunction(
      () => {
        const wall = globalThis.window.__wallProbe;
        return (
          wall !== undefined &&
          wall.focusIndex === 1 &&
          wall.transitioning === false &&
          wall.focusOutlined === true &&
          wall.focusVisible === true
        );
      },
      null,
      { timeout: 2000, polling: 25 },
    );
    await page.waitForTimeout(100);

    await page.evaluate(() => {
      const log = { states: [], media: [] };
      globalThis.__modesQualityLog = log;
      let lastTrackId = null;
      globalThis.window.addEventListener('playback:state', (event) => {
        const detail = event instanceof CustomEvent ? event.detail : null;
        if (detail === null || typeof detail !== 'object') return;
        lastTrackId = detail.trackId ?? null;
        log.states.push({ ...detail, at: globalThis.performance.now() });
      });
      const capture = (type) => (event) => {
        const target = event.target;
        if (!(target instanceof HTMLMediaElement) || !target.matches('audio[data-mfr-audio]')) return;
        log.media.push({
          type,
          trackId: lastTrackId,
          at: globalThis.performance.now(),
          time: target.currentTime,
        });
      };
      globalThis.document.addEventListener('playing', capture('playing'), true);
      globalThis.document.addEventListener('ended', capture('ended'), true);
    });

    const waitFor = async (predicate, timeout = 7000) => {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        if (await predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error('timed out waiting for modes-quality condition');
    };
    const readLog = async () => await page.evaluate(() => globalThis.__modesQualityLog);

    await page.evaluate(() => {
      function findPoint(index) {
        const labels = [...document.querySelectorAll('.wall-card-label')];
        const label =
          labels.find(
            (node) =>
              node instanceof HTMLElement &&
              node.dataset.index === String(index) &&
              node.style.display !== 'none',
          ) ?? null;
        if (!(label instanceof HTMLElement)) return null;
        const transform = globalThis.getComputedStyle(label).transform;
        if (transform === '' || transform === 'none') return null;
        const matrix = new DOMMatrix(transform);
        for (const offset of [0.5, 0.42, 0.58, 0.34, 0.66]) {
          const point = matrix.transformPoint(new DOMPoint(offset * 256, offset * 256));
          const hit = globalThis.document.elementFromPoint(point.x, point.y);
          if (hit instanceof HTMLCanvasElement) return { x: point.x, y: point.y };
        }
        return null;
      }
      globalThis.__modesQualityFindPoint = findPoint;
    });

    const startTrack = stubTracks[1];
    let point = null;
    for (let attempt = 0; attempt < 12 && point === null; attempt += 1) {
      point = await page.evaluate(() => globalThis.__modesQualityFindPoint(1));
      if (point === null) await page.waitForTimeout(120);
    }
    if (point === null) throw new Error('start card is not clickable');
    await page.mouse.click(point.x, point.y);
    await waitForPlaybarTrack(page, { track: startTrack, index: 1 });
    await revealBottomDock(page);

    const defaultMode = await page.locator('.playbar__mode').getAttribute('data-mode');
    const defaultQuality = await page.locator('select.playbar__quality').inputValue();
    const beforeExpiry = await readPlaybarSnapshot(page);
    const beforeExpirySrc = await page.evaluate(() => {
      const audio = document.querySelector('audio[data-mfr-audio]');
      return audio instanceof HTMLAudioElement ? audio.getAttribute('src') : null;
    });
    await waitFor(async () => {
      const refreshed = await page.evaluate(() => {
        const audio = document.querySelector('audio[data-mfr-audio]');
        return (
          audio instanceof HTMLAudioElement &&
          audio.src.includes('quality=high&n=2') &&
          audio.paused === false &&
          audio.currentTime > 0.1
        );
      });
      return refreshed;
    }, 6000);
    const afterExpiry = await readPlaybarSnapshot(page);
    const afterExpirySrc = await page.evaluate(() => {
      const audio = document.querySelector('audio[data-mfr-audio]');
      return audio instanceof HTMLAudioElement ? audio.getAttribute('src') : null;
    });
    result.expiry = {
      requests: streamRequests.filter((entry) => entry.trackId === startTrack.id).length,
      srcChanged: beforeExpirySrc !== null && beforeExpirySrc !== afterExpirySrc,
      stayedPlaying: afterExpiry.audio?.paused === false && afterExpiry.toggleLabel === '暂停',
      advanced:
        typeof beforeExpiry.audio?.currentTime === 'number' &&
        typeof afterExpiry.audio?.currentTime === 'number' &&
        afterExpiry.audio.currentTime > beforeExpiry.audio.currentTime,
    };

    const nextTrack = stubTracks[2];
    await seekPlaybarToRatio(page, 0.66);
    await waitFor(
      () => streamRequests.filter((entry) => entry.trackId === nextTrack.id).length >= 1,
      3000,
    );
    const prefetchedBeforeEnd = streamRequests.filter((entry) => entry.trackId === nextTrack.id).length;
    await seekPlaybarToRatio(page, 0.975);
    await waitForPlaybarTrack(page, { track: nextTrack, index: 2 }, 5000);
    const listLog = await readLog();
    const endedEvent = [...listLog.media].reverse().find((entry) => entry.type === 'ended');
    const playedEvent = listLog.media.find(
      (entry) => entry.type === 'playing' && entry.at > (endedEvent?.at ?? Infinity) && entry.trackId === nextTrack.id,
    );
    result.listAutoNext = {
      from: startTrack.id,
      to: nextTrack.id,
      prefetchedBeforeEnd,
      requestsAfterEnd: streamRequests.filter((entry) => entry.trackId === nextTrack.id).length,
      gapMs:
        endedEvent !== undefined && playedEvent !== undefined
          ? Math.round(playedEvent.at - endedEvent.at)
          : null,
    };

    await page.locator('.playbar__mode').click();
    await page.waitForFunction(
      () => document.querySelector('.playbar__mode')?.getAttribute('data-mode') === 'one',
    );
    const singleRequestsBefore = streamRequests.filter((entry) => entry.trackId === nextTrack.id).length;
    const singleEndedBefore = listLog.media.filter((entry) => entry.type === 'ended').length;
    await seekPlaybarToRatio(page, 0.975);
    await waitFor(async () => {
      const log = await readLog();
      return log.media.filter((entry) => entry.type === 'ended').length > singleEndedBefore;
    }, 5000);
    await waitFor(async () => {
      const log = await readLog();
      const lastEndedAt = [...log.media].reverse().find((entry) => entry.type === 'ended')?.at ?? Infinity;
      const replayed = log.media.some(
        (entry) => entry.type === 'playing' && entry.at > lastEndedAt && entry.trackId === nextTrack.id,
      );
      const audioReady = await page.evaluate(() => {
        const audio = document.querySelector('audio[data-mfr-audio]');
        return (
          audio instanceof HTMLAudioElement &&
          audio.paused === false &&
          audio.currentTime > 0.02 &&
          audio.currentTime < 1.5
        );
      });
      return replayed && audioReady;
    }, 5000);
    const singleSnapshot = await readPlaybarSnapshot(page);
    result.singleLoop = {
      mode: await page.locator('.playbar__mode').getAttribute('data-mode'),
      label: await page.locator('.playbar__mode').getAttribute('aria-label'),
      sameTrack: singleSnapshot.title === nextTrack.name,
      requestsUnchanged:
        streamRequests.filter((entry) => entry.trackId === nextTrack.id).length === singleRequestsBefore,
      focusIndex: singleSnapshot.focusIndex,
    };

    await page.locator('.playbar__mode').click();
    await page.waitForFunction(
      () => document.querySelector('.playbar__mode')?.getAttribute('data-mode') === 'shuffle',
    );
    const shuffleLogBefore = await readLog();
    const shuffleEndedBefore = shuffleLogBefore.media.filter((entry) => entry.type === 'ended').length;
    await seekPlaybarToRatio(page, 0.975);
    await waitFor(async () => {
      const log = await readLog();
      return log.media.filter((entry) => entry.type === 'ended').length > shuffleEndedBefore;
    }, 5000);
    const shuffledTrack = stubTracks[1];
    await waitForPlaybarTrack(page, { track: shuffledTrack, index: 1 }, 5000);
    const shuffleSnapshot = await readPlaybarSnapshot(page);
    result.shuffle = {
      mode: await page.locator('.playbar__mode').getAttribute('data-mode'),
      label: await page.locator('.playbar__mode').getAttribute('aria-label'),
      from: nextTrack.id,
      to: shuffledTrack.id,
      changed: shuffleSnapshot.title === shuffledTrack.name && shuffleSnapshot.title !== nextTrack.name,
      focusIndex: shuffleSnapshot.focusIndex,
    };

    const qualityBefore = await page.evaluate(() => {
      const audio = document.querySelector('audio[data-mfr-audio]');
      return audio instanceof HTMLAudioElement ? audio.currentTime : null;
    });
    await page.locator('select.playbar__quality').selectOption('lossless');
    await waitFor(
      () =>
        streamRequests.some(
          (entry) => entry.trackId === shuffledTrack.id && entry.quality === 'lossless',
        ),
      3000,
    );
    await page.waitForFunction(
      () => {
        const audio = document.querySelector('audio[data-mfr-audio]');
        return (
          audio instanceof HTMLAudioElement &&
          audio.src.includes('quality=high&n=3') &&
          audio.paused === false
        );
      },
      null,
      { timeout: 4000, polling: 25 },
    );
    await page.waitForFunction(
      () => {
        const notice = document.querySelector('.wall-notice');
        return (
          notice instanceof HTMLElement &&
          notice.classList.contains('wall-notice--visible') &&
          notice.textContent?.includes('自动降级为高品') === true
        );
      },
      null,
      { timeout: 2000, polling: 25 },
    );
    const qualityAfter = await page.evaluate(() => {
      const audio = document.querySelector('audio[data-mfr-audio]');
      return audio instanceof HTMLAudioElement ? audio.currentTime : null;
    });
    const qualityLog = await readLog();
    let previousMessage = null;
    let downgradeRuns = 0;
    for (const state of qualityLog.states) {
      if (state.message !== previousMessage && state.message?.includes('自动降级') === true) {
        downgradeRuns += 1;
      }
      previousMessage = state.message;
    }
    const noticeMarker = qualityLog.states.length;

    await page.locator('button[aria-label="下一首"]').click();
    await waitForPlaybarTrack(page, { track: nextTrack, index: 2 }, 5000);
    const afterNextLog = await readLog();
    const qualityAfterNext = afterNextLog.states.slice(noticeMarker);
    result.qualityDowngrade = {
      selected: await page.locator('select.playbar__quality').inputValue(),
      requestQuality: 'lossless',
      notice: qualityLog.states.find((state) => state.message?.includes('自动降级'))?.message ?? null,
      downgradeRuns,
      positionPreserved:
        typeof qualityBefore === 'number' &&
        typeof qualityAfter === 'number' &&
        qualityAfter >= Math.max(0, qualityBefore - 0.8),
      nextTrackRequestedLossless: streamRequests.some(
        (entry) => entry.trackId === nextTrack.id && entry.quality === 'lossless',
      ),
      repeatedPrompt: qualityAfterNext.some(
        (state) =>
          state.trackId === nextTrack.id && state.message?.includes('自动降级') === true,
      ),
    };

    await page.locator('.playbar__mode').click();
    await page.waitForFunction(
      () => document.querySelector('.playbar__mode')?.getAttribute('data-mode') === 'list',
    );
    const finalMode = await page.locator('.playbar__mode').getAttribute('data-mode');
    const finalLog = await readLog();

    mkdirSync(artifactsDir, { recursive: true });
    await page.waitForTimeout(250);
    await page.screenshot({ path: modesQualityScreenshotPath });

    result.ok =
      defaultMode === 'list' &&
      defaultQuality === 'auto' &&
      result.expiry.requests >= 2 &&
      result.expiry.srcChanged === true &&
      result.expiry.stayedPlaying === true &&
      result.expiry.advanced === true &&
      result.listAutoNext.prefetchedBeforeEnd === 1 &&
      result.listAutoNext.requestsAfterEnd === 1 &&
      result.listAutoNext.gapMs !== null &&
      result.listAutoNext.gapMs < MODES_QUALITY_GAP_LIMIT_MS &&
      result.singleLoop.mode === 'one' &&
      result.singleLoop.label === '播放模式：单曲循环' &&
      result.singleLoop.sameTrack === true &&
      result.singleLoop.requestsUnchanged === true &&
      result.singleLoop.focusIndex === 2 &&
      result.shuffle.mode === 'shuffle' &&
      result.shuffle.label === '播放模式：随机播放' &&
      result.shuffle.changed === true &&
      result.shuffle.focusIndex === 1 &&
      result.qualityDowngrade.selected === 'lossless' &&
      result.qualityDowngrade.notice === '当前音质不可用，已自动降级为高品' &&
      result.qualityDowngrade.downgradeRuns === 1 &&
      result.qualityDowngrade.positionPreserved === true &&
      result.qualityDowngrade.nextTrackRequestedLossless === true &&
      result.qualityDowngrade.repeatedPrompt === false &&
      finalMode === 'list' &&
      finalLog.states.every((state) => state.status !== 'failed') &&
      result.consoleErrors.length === 0 &&
      existsSync(modesQualityScreenshotPath);
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    if (session !== null) {
      result.debug = await session.page
        .evaluate(() => {
          const audio = document.querySelector('audio[data-mfr-audio]');
          const log = globalThis.__modesQualityLog ?? null;
          return {
            audio:
              audio instanceof HTMLAudioElement
                ? {
                    currentTime: audio.currentTime,
                    duration: audio.duration,
                    paused: audio.paused,
                    ended: audio.ended,
                    src: audio.getAttribute('src'),
                  }
                : null,
            title: document.querySelector('.playbar__title')?.textContent ?? null,
            mode: document.querySelector('.playbar__mode')?.getAttribute('data-mode') ?? null,
            media: log?.media?.slice(-6) ?? [],
            states: log?.states?.slice(-6) ?? [],
          };
        })
        .catch(() => null);
    }
    result.ok = false;
  } finally {
    if (session !== null) {
      await session.browser.close().catch(() => {});
      session.dev.stop();
      await rm(session.dataDir, { recursive: true, force: true }).catch(() => {});
    }
  }
  result.evidenceExists = existsSync(modesQualityScreenshotPath);
  result.ok = result.ok && result.evidenceExists;
  return result;
}

async function runFocusAnimation() {
  const result = {
    ok: false,
    scenario: 'focus-animation',
    limitMs: FOCUS_ANIMATION_LIMIT_MS,
    fpsLimit: FOCUS_ANIMATION_FPS_LIMIT,
    initial: null,
    switches: [],
    completedSwitches: 0,
    maxDurationMs: null,
    visibilityFailures: 0,
    sampledFrames: 0,
    fps: null,
    sheetFrames: 0,
    interruption: null,
    reducedMotion: null,
    consoleErrors: [],
    evidence: ['artifacts/focus-animation.png'],
    evidenceExists: false,
  };
  let session = null;
  try {
    session = await openDev({ probe: true });
    const { page } = session;
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const url = message.location()?.url ?? '';
      if (isClickNoise(message.text(), url)) return;
      result.consoleErrors.push(`${message.text()} ${url}`);
    });
    page.on('pageerror', (error) => result.consoleErrors.push(error.message));

    await page.goto(`${WEB_URL}?fixture=2000&probe=1`, { waitUntil: 'commit' });
    await page.waitForFunction(
      () => (globalThis.window.__wallProbe?.cardCount ?? 0) === 2000,
      null,
      { timeout: 30_000, polling: 50 },
    );
    await page.waitForTimeout(1200);

    result.initial = await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      return {
        focusIndex: wall?.focusIndex ?? null,
        transitioning: wall?.transitioning ?? true,
        progress: wall?.transitionProgress ?? null,
        outlineVisible: wall?.focusOutlined ?? false,
        focusVisible: wall?.focusVisible ?? false,
      };
    });

    const sequential = await page.evaluate(async () => {
      const wall = globalThis.window.__wallProbe;
      const canvas = document.querySelector('.wall-host canvas');
      if (wall === undefined || !(canvas instanceof HTMLCanvasElement)) {
        throw new Error('wall canvas or probe missing');
      }
      const sheet = document.createElement('canvas');
      sheet.width = 960;
      sheet.height = 900;
      const sheetContext = sheet.getContext('2d');
      if (sheetContext === null) throw new Error('contact sheet context unavailable');
      let sheetFrames = 0;
      const drawCell = (progress) => {
        if (sheetFrames >= 6) return;
        const column = sheetFrames % 2;
        const row = Math.floor(sheetFrames / 2);
        sheetContext.drawImage(
          canvas,
          0,
          0,
          canvas.width,
          canvas.height,
          column * 480,
          row * 300,
          480,
          300,
        );
        sheetContext.fillStyle = 'rgba(7, 9, 16, 0.76)';
        sheetContext.fillRect(column * 480 + 10, row * 300 + 10, 112, 28);
        sheetContext.fillStyle = '#f4f7fb';
        sheetContext.font = '600 14px system-ui, sans-serif';
        sheetContext.fillText(
          `缓动 ${Math.round(progress * 100)}%`,
          column * 480 + 20,
          row * 300 + 29,
        );
        sheetFrames += 1;
      };
      drawCell(0);

      const switches = [];
      const frameTimes = [];
      let visibilityFailures = 0;
      for (let index = 0; index < 20; index += 1) {
        const from = wall.focusIndex;
        const target = Math.min(from + 1, wall.trackCount - 1);
        const startedAt = performance.now();
        wall.setFocus(target);
        let sawTransition = false;
        let localFrames = 0;
        let minimumProgress = 1;
        const sample = await new Promise((resolve) => {
          const tick = (now) => {
            if (wall.transitioning) {
              sawTransition = true;
              localFrames += 1;
              frameTimes.push(now);
              minimumProgress = Math.min(minimumProgress, wall.transitionProgress);
              if (!wall.focusVisible) visibilityFailures += 1;
              if (index === 0) {
                const thresholds = [0.2, 0.4, 0.6, 0.8, 1];
                while (
                  sheetFrames < 6 &&
                  wall.transitionProgress >= thresholds[sheetFrames - 1]
                ) {
                  drawCell(wall.transitionProgress);
                }
              }
            }
            if (sawTransition && !wall.transitioning) {
              if (index === 0 && sheetFrames < 6) drawCell(1);
              resolve({
                from,
                to: target,
                sawTransition,
                durationMs: wall.transitionMs,
                frames: localFrames,
                minimumProgress,
                visible: wall.focusVisible,
                completed: Math.round(now - startedAt),
              });
              return;
            }
            if (now - startedAt > 1500) {
              resolve({
                from,
                to: target,
                sawTransition,
                durationMs: null,
                frames: localFrames,
                minimumProgress,
                visible: wall.focusVisible,
                completed: null,
                timedOut: true,
              });
              return;
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        switches.push(sample);
        if (sample.timedOut) break;
      }
      const elapsed =
        frameTimes.length > 1 ? frameTimes[frameTimes.length - 1] - frameTimes[0] : 0;
      return {
        switches,
        visibilityFailures,
        sampledFrames: frameTimes.length,
        fps: elapsed > 0 ? ((frameTimes.length - 1) * 1000) / elapsed : 0,
        sheetFrames,
        sheetData: sheet.toDataURL('image/png'),
      };
    });

    const { sheetData, ...sequentialSummary } = sequential;
    result.switches = sequentialSummary.switches;
    result.completedSwitches = sequentialSummary.switches.filter(
      (entry) => entry.completed !== null && entry.sawTransition && entry.visible,
    ).length;
    result.maxDurationMs =
      sequentialSummary.switches.length === 0
        ? null
        : Math.max(...sequentialSummary.switches.map((entry) => entry.durationMs ?? Number.POSITIVE_INFINITY));
    result.visibilityFailures = sequentialSummary.visibilityFailures;
    result.sampledFrames = sequentialSummary.sampledFrames;
    result.fps = Math.round(sequentialSummary.fps * 10) / 10;
    result.sheetFrames = sequentialSummary.sheetFrames;

    const interruption = await page.evaluate(async () => {
      const wall = globalThis.window.__wallProbe;
      let frames = 0;
      let visibilityFailures = 0;
      let progressRestarts = 0;
      let previousProgress = 1;
      let sawTransition = false;
      let injecting = true;
      const monitor = new Promise((resolve) => {
        const tick = () => {
          if (wall.transitioning) {
            sawTransition = true;
            frames += 1;
            if (!wall.focusVisible) visibilityFailures += 1;
            if (wall.transitionProgress + 0.02 < previousProgress) progressRestarts += 1;
            previousProgress = wall.transitionProgress;
          }
          if (!injecting && sawTransition && !wall.transitioning) {
            resolve();
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const from = wall.focusIndex;
      for (let index = 0; index < 5; index += 1) {
        wall.setFocus(Math.min(wall.focusIndex + 1, wall.trackCount - 1));
        if (index < 4) await new Promise((resolve) => setTimeout(resolve, 120));
      }
      injecting = false;
      await monitor;
      return {
        switches: 5,
        from,
        to: wall.focusIndex,
        frames,
        progressRestarts,
        visibilityFailures,
        durationMs: wall.transitionMs,
        transitioning: wall.transitioning,
        focusVisible: wall.focusVisible,
      };
    });
    result.interruption = interruption;

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${WEB_URL}?fixture=2000&probe=1`, { waitUntil: 'commit' });
    await page.waitForFunction(
      () => (globalThis.window.__wallProbe?.cardCount ?? 0) === 2000,
      null,
      { timeout: 30_000, polling: 50 },
    );
    result.reducedMotion = await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      if (wall === undefined) throw new Error('wall probe missing');
      const from = wall.focusIndex;
      const to = Math.min(from + 1, wall.trackCount - 1);
      wall.setFocus(to);
      return {
        from,
        to: wall.focusIndex,
        transitioning: wall.transitioning,
        progress: wall.transitionProgress,
        durationMs: wall.transitionMs,
        outlineVisible: wall.focusOutlined,
        focusVisible: wall.focusVisible,
      };
    });

    mkdirSync(artifactsDir, { recursive: true });
    const payload = sheetData.startsWith('data:image/png;base64,')
      ? sheetData.slice('data:image/png;base64,'.length)
      : '';
    if (payload === '') throw new Error('contact sheet PNG missing');
    await writeFile(focusAnimationScreenshotPath, Buffer.from(payload, 'base64'));

    result.ok =
      result.initial?.transitioning === false &&
      result.initial?.progress === 1 &&
      result.initial?.outlineVisible === true &&
      result.initial?.focusVisible === true &&
      result.completedSwitches === 20 &&
      result.maxDurationMs !== null &&
      result.maxDurationMs <= FOCUS_ANIMATION_LIMIT_MS &&
      result.visibilityFailures === 0 &&
      result.sampledFrames > 0 &&
      result.fps !== null &&
      result.fps >= FOCUS_ANIMATION_FPS_LIMIT &&
      result.sheetFrames === 6 &&
      result.interruption?.switches === 5 &&
      result.interruption?.progressRestarts >= 3 &&
      result.interruption?.visibilityFailures === 0 &&
      result.interruption?.durationMs <= FOCUS_ANIMATION_LIMIT_MS &&
      result.interruption?.transitioning === false &&
      result.interruption?.focusVisible === true &&
      result.reducedMotion?.to === result.reducedMotion?.from + 1 &&
      result.reducedMotion?.transitioning === false &&
      result.reducedMotion?.progress === 1 &&
      result.reducedMotion?.durationMs === 0 &&
      result.reducedMotion?.outlineVisible === true &&
      result.reducedMotion?.focusVisible === true &&
      result.consoleErrors.length === 0 &&
      existsSync(focusAnimationScreenshotPath);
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
  result.evidenceExists = existsSync(focusAnimationScreenshotPath);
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
    'modes-quality': runModesQuality,
    'focus-animation': runFocusAnimation,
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
