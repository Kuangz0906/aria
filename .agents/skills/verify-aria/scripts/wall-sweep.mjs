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
const SWEEP_MS = 8000;
const skillDir = fileURLToPath(new URL('..', import.meta.url));
const artifactsDir = join(skillDir, 'artifacts');
const screenshotPath = join(artifactsDir, 'wall-sweep.png');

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

async function run() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-wall-sweep-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    cardCount: null,
    trackCount: null,
    fillCount: null,
    coverLoaded: null,
    coverFailed: null,
    placeholderCount: null,
    labelCount: null,
    labelsVisible: null,
    sweepMs: SWEEP_MS,
    sweepFrames: null,
    fps: null,
    reportFps: null,
    fpsLimit: FPS_LIMIT,
    buildMs: null,
    consoleErrors: [],
    evidence: 'artifacts/wall-sweep.png',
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
        return wall !== undefined && wall.cardCount === 2000 && wall.trackCount === 2000 && wall.fillCount === 0;
      },
      null,
      { timeout: 30_000, polling: 50 },
    );
    await page.waitForFunction(
      () => {
        const wall = globalThis.window.__wallProbe;
        if (wall === undefined || wall.coverQueue !== 0 || wall.coverLoaded <= 0) return false;
        return wall.coverLoaded + wall.coverFailed >= 150;
      },
      null,
      { timeout: 30_000, polling: 100 },
    );
    await page.waitForTimeout(500);

    const sweep = await page.evaluate(async (durationMs) => {
      const probe = globalThis.window.__wallProbe;
      if (probe === undefined) throw new Error('__wallProbe missing');
      const startedAt = performance.now();
      let frames = 0;
      await new Promise((resolve) => {
        const step = (now) => {
          const elapsed = now - startedAt;
          const degrees = ((elapsed / durationMs) * 360) % 360;
          probe.setAngle(degrees);
          frames += 1;
          if (elapsed >= durationMs) {
            resolve();
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      const elapsed = performance.now() - startedAt;
      return { frames, elapsedMs: elapsed, fps: frames / (elapsed / 1000) };
    }, SWEEP_MS);
    result.sweepFrames = sweep.frames;
    result.fps = Number(sweep.fps.toFixed(2));

    await page.waitForTimeout(600);
    const state = await page.evaluate(() => {
      const probe = globalThis.window.__wallProbe;
      const labels = [...globalThis.document.querySelectorAll('.wall-card-label')];
      const visible = labels.filter((el) => el instanceof HTMLElement && el.style.display !== 'none');
      return {
        cardCount: probe?.cardCount ?? null,
        trackCount: probe?.trackCount ?? null,
        fillCount: probe?.fillCount ?? null,
        coverLoaded: probe?.coverLoaded ?? null,
        coverFailed: probe?.coverFailed ?? null,
        placeholderCount: probe?.placeholderCount ?? null,
        labelCount: probe?.labelCount ?? null,
        labelsVisible: visible.length,
        buildMs: probe?.buildMs ?? null,
        report: globalThis.window.__probe?.report() ?? null,
      };
    });
    result.cardCount = state.cardCount;
    result.trackCount = state.trackCount;
    result.fillCount = state.fillCount;
    result.coverLoaded = state.coverLoaded;
    result.coverFailed = state.coverFailed;
    result.placeholderCount = state.placeholderCount;
    result.labelCount = state.labelCount;
    result.labelsVisible = state.labelsVisible;
    result.buildMs = state.buildMs;
    result.reportFps = state.report?.frames?.fps ?? null;

    await page.evaluate(() => globalThis.window.__wallProbe?.setAngle(0));
    await page.waitForFunction(
      () => (globalThis.window.__wallProbe?.coverQueue ?? 0) === 0,
      null,
      { timeout: 30_000, polling: 100 },
    );
    await page.waitForTimeout(500);
    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: screenshotPath });

    result.ok =
      result.cardCount === 2000 &&
      result.trackCount === 2000 &&
      result.fillCount === 0 &&
      result.coverLoaded !== null &&
      result.coverLoaded > 0 &&
      result.labelCount !== null &&
      result.labelCount > 0 &&
      result.labelsVisible !== null &&
      result.labelsVisible > 0 &&
      result.fps !== null &&
      result.fps >= FPS_LIMIT &&
      result.sweepFrames !== null &&
      result.sweepFrames > 0 &&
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
