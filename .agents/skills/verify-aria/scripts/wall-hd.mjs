import { existsSync, mkdirSync } from 'node:fs';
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
const TRACK_COUNT = 100;
const skillDir = fileURLToPath(new URL('..', import.meta.url));
const artifactsDir = join(skillDir, 'artifacts');
const screenshotPath = join(artifactsDir, 'wall-hd.png');
const focusScreenshotPath = join(artifactsDir, 'wall-hd-focus.png');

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
    `no browser channel: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

function coverSvg(index) {
  const hue = (index * 47) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800">
    <rect width="800" height="800" fill="hsl(${hue},58%,38%)"/>
    <path d="M0 0h800v800H0z" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="8"/>
    <circle cx="400" cy="380" r="245" fill="rgba(4,10,22,.32)"/>
    <text x="400" y="455" text-anchor="middle" font-family="system-ui,sans-serif"
      font-size="210" font-weight="700" fill="white">${index}</text>
    <text x="400" y="650" text-anchor="middle" font-family="system-ui,sans-serif"
      font-size="38" fill="rgba(255,255,255,.72)">ARIA HD COVER</text>
  </svg>`;
}

function silentWavDataUrl() {
  const sampleRate = 8_000;
  const sampleCount = 800;
  const bytes = Buffer.alloc(44 + sampleCount);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + sampleCount, 4);
  bytes.write('WAVE', 8);
  bytes.write('fmt ', 12);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate, 28);
  bytes.writeUInt16LE(1, 32);
  bytes.writeUInt16LE(8, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(sampleCount, 40);
  bytes.fill(128, 44);
  return `data:audio/wav;base64,${bytes.toString('base64')}`;
}

function buildTracks() {
  return Array.from({ length: TRACK_COUNT }, (_, index) => ({
    id: `qq:hd-${index}`,
    provider: 'qq',
    accountId: 'qq:dev',
    remoteId: `hd-${index}`,
    name: `高清封面测试 ${index + 1}`,
    artists: ['验证歌手'],
    album: '高清封面专辑',
    coverUrl: `https://y.gtimg.cn/music/photo_new/T002R300x300M000HD${index}.jpg`,
    durationMs: 180_000,
    playable: true,
    playlistIds: ['qq:pl-hd'],
    order: index,
    playlistOrders: { 'qq:pl-hd': index },
  }));
}

async function readState(page) {
  return page.evaluate(() => {
    const wall = globalThis.window.__wallProbe;
    return {
      angle: wall?.angle ?? null,
      coverLoaded: wall?.coverLoaded ?? 0,
      detailCoverLoaded: wall?.detailCoverLoaded ?? 0,
      detailCoverFailed: wall?.detailCoverFailed ?? 0,
      coverQueue: wall?.coverQueue ?? -1,
      detailCoverQueue: wall?.detailCoverQueue ?? -1,
      heroCoverIndex: wall?.heroCoverIndex ?? null,
      focusIndex: wall?.focusIndex ?? null,
      focusOutlined: wall?.focusOutlined ?? false,
      focusVisible: wall?.focusVisible ?? false,
      transitioning: wall?.transitioning ?? false,
      roamPhase: wall?.roamPhase ?? null,
      events: globalThis.window.__hdFocusEvents ?? 0,
    };
  });
}

async function waitForRoamSettle(page, minEvents) {
  await page.waitForFunction(
    (expected) => {
      const wall = globalThis.window.__wallProbe;
      return (
        (globalThis.window.__hdFocusEvents ?? 0) >= expected &&
        wall?.transitioning === false &&
        wall?.roamPhase === 'idle' &&
        wall?.focusOutlined === false &&
        wall?.focusVisible === true
      );
    },
    minEvents,
    { timeout: 6_000, polling: 25 },
  );
}

async function main() {
  const result = {
    ok: false,
    scenario: 'wall-hd',
    trackCount: TRACK_COUNT,
    coverRequests: { small: 0, large: 0 },
    initial: null,
    drag: null,
    wheel: null,
    focus: null,
    consoleErrors: [],
    evidence: ['artifacts/wall-hd.png', 'artifacts/wall-hd-focus.png'],
    evidenceExists: false,
  };
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-wall-hd-'));
  const dev = startDev({
    env: { MFR_DATA_DIR: dataDir, MFR_DEV_FAKE_LOGIN: '1' },
  });
  let browser = null;
  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    const [webReady, healthReady] = await Promise.all([
      waitForHttp(WEB_URL, { deadline, child: dev.child }),
      waitForHttp(HEALTH_URL, { deadline, child: dev.child }),
    ]);
    if (!webReady || !healthReady) throw new Error('dev server did not become ready');

    browser = await launchBrowser();
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1.5,
    });
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const text = message.text();
      const url = message.location()?.url ?? '';
      if (url.endsWith('/favicon.ico') || url.includes('fake.invalid') || text.includes('fake.invalid')) {
        return;
      }
      result.consoleErrors.push(`${text} ${url}`);
    });
    page.on('pageerror', (error) => result.consoleErrors.push(error.message));

    const login = await page.request.post(new URL('/api/dev/fake-login', HEALTH_URL).toString());
    if (!login.ok()) throw new Error(`fake login failed: ${login.status()}`);

    const tracks = buildTracks();
    await page.route('**/api/library', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ playlists: [], tracks, updatedAt: 1 }),
      });
    });
    await page.route('**/api/cover**', async (route) => {
      const requestUrl = new URL(route.request().url());
      const size = requestUrl.searchParams.get('size');
      const cover = requestUrl.searchParams.get('url') ?? '';
      const index = Number(/HD(\d+)\.jpg$/.exec(cover)?.[1] ?? 0);
      if (size === 's') result.coverRequests.small += 1;
      if (size === 'l') result.coverRequests.large += 1;
      await route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        headers: { 'cache-control': 'no-store' },
        body: coverSvg(index),
      });
    });
    const silentAudio = silentWavDataUrl();
    await page.route('**/api/tracks/*/stream', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          url: silentAudio,
          expiresAt: Date.now() + 300_000,
          quality: 'standard',
        }),
      });
    });

    await page.goto(WEB_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      (expected) => {
        const wall = globalThis.window.__wallProbe;
        return (
          wall?.trackCount === expected &&
          wall.coverLoaded >= 30 &&
          wall.detailCoverLoaded >= 25 &&
          wall.coverQueue === 0 &&
          wall.detailCoverQueue === 0
        );
      },
      TRACK_COUNT,
      { timeout: 15_000, polling: 50 },
    );
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      globalThis.window.__hdFocusEvents = 0;
      globalThis.window.addEventListener('wall:focuschange', () => {
        globalThis.window.__hdFocusEvents += 1;
      });
    });
    result.initial = await readState(page);

    const box = await page.locator('.wall-host canvas').boundingBox();
    if (!box) throw new Error('wall canvas missing');
    const x = box.x + box.width * 0.72;
    const y = box.y + box.height * 0.45;

    await page.evaluate(() => {
      const frames = { times: [], running: true };
      globalThis.window.__hdFrames = frames;
      const tick = (time) => {
        if (!frames.running) return;
        frames.times.push(time);
        globalThis.window.requestAnimationFrame(tick);
      };
      globalThis.window.requestAnimationFrame(tick);
    });
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let step = 1; step <= 20; step += 1) {
      await page.mouse.move(x - step * 25, y);
      await page.waitForTimeout(16);
    }
    await page.mouse.up();
    const frameReport = await page.evaluate(() => {
      const frames = globalThis.window.__hdFrames;
      frames.running = false;
      const times = frames.times;
      const spanMs = times.length >= 2 ? times[times.length - 1] - times[0] : 0;
      return {
        frames: times.length,
        spanMs,
        fps: spanMs > 0 ? Math.round((times.length / spanMs) * 1000 * 100) / 100 : null,
      };
    });
    await waitForRoamSettle(page, 1);
    const afterDrag = await readState(page);
    result.drag = {
      beforeAngle: result.initial.angle,
      afterAngle: afterDrag.angle,
      angleChanged: afterDrag.angle !== result.initial.angle,
      focusParked: afterDrag.focusIndex !== result.initial.focusIndex,
      stayedUnfocused: afterDrag.focusOutlined === false,
      detailStillResident: afterDrag.detailCoverLoaded > 0,
      frames: frameReport.frames,
      spanMs: Math.round(frameReport.spanMs),
      fps: frameReport.fps,
    };

    const eventsBeforeWheel = afterDrag.events;
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -520);
    await waitForRoamSettle(page, eventsBeforeWheel + 1);
    const afterWheel = await readState(page);
    result.wheel = {
      beforeAngle: afterDrag.angle,
      afterAngle: afterWheel.angle,
      turned: afterWheel.angle !== afterDrag.angle,
      focusParked: afterWheel.focusIndex !== afterDrag.focusIndex,
      stayedUnfocused: afterWheel.focusOutlined === false,
      detailStillResident: afterWheel.detailCoverLoaded > 0,
    };

    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: screenshotPath });

    const centerX = box.x + box.width * 0.5;
    const centerY = box.y + box.height * 0.42;
    await page.mouse.click(centerX, centerY);
    await page.waitForFunction(
      () => {
        const wall = globalThis.window.__wallProbe;
        return (
          wall?.focusOutlined === true &&
          wall?.focusVisible === true &&
          wall?.transitioning === false &&
          wall?.heroCoverIndex === wall?.focusIndex
        );
      },
      null,
      { timeout: 4_000, polling: 25 },
    );
    const afterFocus = await readState(page);
    result.focus = {
      focusIndex: afterFocus.focusIndex,
      heroCoverIndex: afterFocus.heroCoverIndex,
      heroMatchesFocus: afterFocus.heroCoverIndex === afterFocus.focusIndex,
      outlined: afterFocus.focusOutlined,
      visible: afterFocus.focusVisible,
      detailStillResident: afterFocus.detailCoverLoaded > 0,
      detailCoverFailed: afterFocus.detailCoverFailed,
    };
    await page.screenshot({ path: focusScreenshotPath });

    result.ok =
      result.coverRequests.small >= 30 &&
      result.coverRequests.large >= 25 &&
      result.initial.detailCoverLoaded >= 25 &&
      result.initial.detailCoverFailed === 0 &&
      result.initial.coverQueue === 0 &&
      result.initial.detailCoverQueue === 0 &&
      result.drag.angleChanged === true &&
      result.drag.focusParked === true &&
      result.drag.stayedUnfocused === true &&
      result.drag.detailStillResident === true &&
      result.drag.fps !== null &&
      result.drag.fps >= 55 &&
      result.wheel.turned === true &&
      result.wheel.focusParked === true &&
      result.wheel.stayedUnfocused === true &&
      result.wheel.detailStillResident === true &&
      result.focus.outlined === true &&
      result.focus.visible === true &&
      result.focus.heroMatchesFocus === true &&
      result.focus.detailStillResident === true &&
      result.focus.detailCoverFailed === 0 &&
      result.consoleErrors.length === 0 &&
      existsSync(screenshotPath) &&
      existsSync(focusScreenshotPath);
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    if (browser !== null) await browser.close().catch(() => {});
    dev.stop();
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
  result.evidenceExists = existsSync(screenshotPath);
  result.ok = result.ok && result.evidenceExists;
  console.log(JSON.stringify(result));
  process.exitCode = result.ok ? 0 : 1;
}

await main();
