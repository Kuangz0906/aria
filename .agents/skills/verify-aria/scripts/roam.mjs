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
const FPS_LIMIT = 55;
const SETTLE_MS = 600;
const DRAG_MS = 2000;
const skillDir = fileURLToPath(new URL('..', import.meta.url));
const artifactsDir = join(skillDir, 'artifacts');
const screenshotPath = join(artifactsDir, 'roam.png');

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

function isNoise(text, url) {
  if (url.endsWith('/favicon.ico')) return true;
  if (text.includes('fake.invalid')) return true;
  if (text.includes('broken-cover') || url.includes('broken-cover')) return true;
  if (url.includes('/api/cover') && text.includes('400')) return true;
  return false;
}

function round(value, places = 6) {
  return Number(value.toFixed(places));
}

async function run() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-roam-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    rows: null,
    cardCount: null,
    offsetRight: null,
    offsetLeft: null,
    scrollBefore: null,
    scrollAfter: null,
    scrollLimit: null,
    rotationBefore: null,
    rotationAfter: null,
    focusBeforeDrag: null,
    focusAfterDrag: null,
    focusAfterTap: null,
    fps: null,
    fpsLimit: FPS_LIMIT,
    consoleErrors: [],
    evidence: 'artifacts/roam.png',
  };
  let browser;

  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    const [webReady, healthReady] = await Promise.all([
      waitForHttp(WEB_URL, { deadline, child: dev.child }),
      waitForHttp(HEALTH_URL, { deadline, child: dev.child }),
    ]);
    if (webReady === null || healthReady === null) throw new Error('dev server did not become ready');

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const url = message.location()?.url ?? '';
      if (isNoise(message.text(), url)) return;
      result.consoleErrors.push(`${message.text()} ${url}`);
    });
    page.on('pageerror', (error) => result.consoleErrors.push(error.message));
    await page.goto(`${WEB_URL}?fixture=2000&probe=1`, { waitUntil: 'commit' });
    await page.waitForFunction(
      () => {
        const wall = globalThis.window.__wallProbe;
        return (
          wall !== undefined &&
          wall.cardCount === 2000 &&
          typeof wall.setPointer === 'function' &&
          typeof wall.scrollOffset === 'number'
        );
      },
      null,
      { timeout: 30_000, polling: 50 },
    );

    await page.waitForFunction(
      () => globalThis.window.__wallProbe.coverQueue === 0,
      null,
      { timeout: 30_000, polling: 50 },
    );
    const shape = await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      return { rows: wall.rows, cardCount: wall.cardCount };
    });
    result.rows = shape.rows;
    result.cardCount = shape.cardCount;

    await page.evaluate((settleMs) => new Promise((resolve) => {
      const wall = globalThis.window.__wallProbe;
      wall.setParallaxIntensity(1);
      wall.setPointer({ x: 1, y: 0 });
      setTimeout(resolve, settleMs);
    }), SETTLE_MS);
    result.offsetRight = round(await page.evaluate(() => globalThis.window.__wallProbe.wallOffsetX));

    await page.evaluate((settleMs) => new Promise((resolve) => {
      globalThis.window.__wallProbe.setPointer({ x: -1, y: 0 });
      setTimeout(resolve, settleMs);
    }), SETTLE_MS);
    result.offsetLeft = round(await page.evaluate(() => globalThis.window.__wallProbe.wallOffsetX));

    const centerX = 640;
    const centerY = 400;
    await page.mouse.move(centerX, centerY);
    result.scrollBefore = round(await page.evaluate(() => globalThis.window.__wallProbe.scrollOffset));
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(SETTLE_MS);
    const wheel = await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      return { scrollOffset: wall.scrollOffset, scrollLimit: wall.scrollLimit };
    });
    result.scrollAfter = round(wheel.scrollOffset);
    result.scrollLimit = round(wheel.scrollLimit);

    const beforeDrag = await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      return { rotation: wall.roamRotation, focusIndex: wall.focusIndex };
    });
    result.rotationBefore = round(beforeDrag.rotation);
    result.focusBeforeDrag = beforeDrag.focusIndex;

    await page.mouse.move(centerX - 60, centerY);
    await page.mouse.down();
    await page.evaluate((durationMs) => {
      globalThis.window.__roamFrames = 0;
      globalThis.window.__roamStart = performance.now();
      const tick = () => {
        globalThis.window.__roamFrames += 1;
        if (performance.now() - globalThis.window.__roamStart < durationMs) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, DRAG_MS);
    for (let step = 1; step <= 8; step += 1) {
      await page.mouse.move(centerX - 60 + step * 15, centerY);
      await page.waitForTimeout(240);
    }
    await page.mouse.up();
    await page.waitForFunction(
      () => performance.now() - globalThis.window.__roamStart >= 2000,
      null,
      { timeout: 10_000, polling: 50 },
    );
    const timing = await page.evaluate(() => ({
      frames: globalThis.window.__roamFrames,
      elapsed: performance.now() - globalThis.window.__roamStart,
    }));
    result.fps = round(timing.frames / (timing.elapsed / 1000), 2);

    const afterDrag = await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      return { rotation: wall.roamRotation, focusIndex: wall.focusIndex };
    });
    result.rotationAfter = round(afterDrag.rotation);
    result.focusAfterDrag = afterDrag.focusIndex;

    const clickPoints = [
      [centerX, centerY],
      [centerX + 120, centerY],
      [centerX - 120, centerY],
      [centerX, centerY + 90],
    ];
    result.focusAfterTap = result.focusAfterDrag;
    for (const [x, y] of clickPoints) {
      await page.mouse.click(x, y);
      result.focusAfterTap = await page.evaluate(() => globalThis.window.__wallProbe.focusIndex);
      if (result.focusAfterTap !== result.focusAfterDrag) break;
    }

    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: screenshotPath });

    result.ok =
      result.rows === 10 &&
      result.cardCount === 2000 &&
      result.offsetRight > 0.3 &&
      result.offsetLeft < result.offsetRight - 0.5 &&
      Math.abs(result.scrollAfter - result.scrollBefore) > 0.01 &&
      Math.abs(result.scrollAfter) <= result.scrollLimit + 0.000001 &&
      Math.abs(result.rotationAfter - result.rotationBefore) > 0.01 &&
      result.focusAfterDrag === result.focusBeforeDrag &&
      result.focusAfterTap !== result.focusAfterDrag &&
      result.fps >= FPS_LIMIT &&
      result.consoleErrors.length === 0 &&
      existsSync(screenshotPath);
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    if (browser !== undefined) await browser.close().catch(() => {});
    dev.stop();
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
  process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1));
}

void run();
