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
  repoRoot,
  startDev,
  waitForHttp,
} from '../../../../tests/e2e/lib/run-dev.mjs';

const CHANNELS = ['chrome', 'msedge'];
const BUILD_LIMIT_MS = 500;
const FPS_LIMIT = 55;
const MIN_COVERAGE = 0.12;
const ANGLES = [0, 90, 180, 270];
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

async function coverage(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('.wall-host canvas');
    if (!(canvas instanceof HTMLCanvasElement)) return null;
    const scratch = document.createElement('canvas');
    scratch.width = 320;
    scratch.height = 200;
    const context = scratch.getContext('2d');
    if (context === null) return null;
    context.drawImage(canvas, 0, 0, scratch.width, scratch.height);
    const pixels = context.getImageData(0, 0, scratch.width, scratch.height).data;
    let lit = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index] + pixels[index + 1] + pixels[index + 2] > 90) lit += 1;
    }
    return lit / (scratch.width * scratch.height);
  });
}

async function run() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-wall-layout-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    buildMs: null,
    buildLimitMs: BUILD_LIMIT_MS,
    cardCount: null,
    fps: null,
    fpsLimit: FPS_LIMIT,
    coverage: {},
    angleViaSlider: null,
    sliderLabel: null,
    rippleTime: null,
    consoleErrors: [],
    evidence: ANGLES.map((angle) => `artifacts/wall-${angle}.png`),
    evidenceExists: false,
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
      if (url.endsWith('/favicon.ico')) return;
      // S31's fixture has dead cover URLs that the proxy rejects with 400.
      if (url.includes('/api/cover') && message.text().includes('400')) return;
      result.consoleErrors.push(`${message.text()} ${url}`);
    });
    page.on('pageerror', (error) => result.consoleErrors.push(error.message));
    await page.goto(`${WEB_URL}?fixture=2000&probe=1`, { waitUntil: 'commit' });
    await page.waitForFunction(
      () => {
        const wall = globalThis.window.__wallProbe;
        return wall !== undefined && wall.cardCount === 2000;
      },
      null,
      { timeout: 30_000, polling: 50 },
    );
    result.buildMs = await page.evaluate(() => globalThis.window.__wallProbe?.buildMs ?? null);
    result.cardCount = await page.evaluate(() => globalThis.window.__wallProbe?.cardCount ?? null);
    result.sliderLabel = await page.locator('input.wall-slider').getAttribute('aria-label');

    await page.waitForTimeout(3000);
    const report = await page.evaluate(() => globalThis.window.__probe?.report() ?? null);
    result.fps = report?.frames?.fps ?? null;

    mkdirSync(artifactsDir, { recursive: true });
    for (const angle of ANGLES) {
      await page.evaluate((degrees) => globalThis.window.__wallProbe?.setAngle(degrees), angle);
      await page.waitForTimeout(200);
      result.coverage[angle] = await coverage(page);
      await page.screenshot({ path: join(artifactsDir, `wall-${angle}.png`) });
    }

    await page.locator('input.wall-slider').evaluate((slider) => {
      slider.value = '45';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    result.angleViaSlider = await page.evaluate(() => globalThis.window.__wallProbe?.angle ?? null);

    await page.mouse.click(640, 400);
    await page.waitForTimeout(80);
    result.rippleTime = await page.evaluate(() => globalThis.window.__wallProbe?.rippleTime ?? null);

    result.evidenceExists = ANGLES.every((angle) => existsSync(join(artifactsDir, `wall-${angle}.png`)));
    result.ok =
      result.buildMs !== null &&
      result.buildMs <= BUILD_LIMIT_MS &&
      result.cardCount === 2000 &&
      result.fps !== null &&
      result.fps >= FPS_LIMIT &&
      ANGLES.every((angle) => (result.coverage[angle] ?? 0) >= MIN_COVERAGE) &&
      result.angleViaSlider === 45 &&
      result.sliderLabel === '旋转墙面' &&
      result.rippleTime !== null &&
      result.rippleTime < 0.5 &&
      result.consoleErrors.length === 0 &&
      result.evidenceExists;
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
