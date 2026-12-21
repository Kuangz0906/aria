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
const FPS_LIMIT = 55;
const INPUT_LIMIT_MS = 50;
const skillDir = fileURLToPath(new URL('..', import.meta.url));
const artifactsDir = join(skillDir, 'artifacts');
const COVER_URL = '/api/cover';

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

function isNoise(text, url) {
  if (url.endsWith('/favicon.ico')) return true;
  if (text.includes('fake.invalid')) return true;
  if (text.includes('broken-cover') || url.includes('broken-cover')) return true;
  // The fixture's deliberately broken URL is proxied through /api/cover, which
  // rejects it with 400; the browser then logs a generic resource error.
  if (url.includes('/api/cover') && text.includes('400')) return true;
  return false;
}

async function run() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-cover-loading-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    cardCount: null,
    coverLoaded: null,
    coverFailed: null,
    placeholderCount: null,
    coverQueue: null,
    fps: null,
    settledFps: null,
    fpsLimit: FPS_LIMIT,
    inputP50Ms: null,
    inputP95Ms: null,
    inputLimitMs: INPUT_LIMIT_MS,
    coverApi: null,
    consoleErrors: [],
    evidence: 'artifacts/cover-loading.png',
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
      if (isNoise(message.text(), url)) return;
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
    result.cardCount = await page.evaluate(() => globalThis.window.__wallProbe?.cardCount ?? null);

    // Let the load queue fill the visible cards, then rotate to force another batch.
    await page.waitForTimeout(2500);
    await page.evaluate(() => globalThis.window.__wallProbe?.setAngle(40));
    await page.waitForTimeout(2000);
    await page.evaluate(() => globalThis.window.__wallProbe?.setAngle(95));
    await page.waitForTimeout(1500);

    const state = await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      return {
        coverLoaded: wall?.coverLoaded ?? null,
        coverFailed: wall?.coverFailed ?? null,
        placeholderCount: wall?.placeholderCount ?? null,
        coverQueue: wall?.coverQueue ?? null,
      };
    });
    result.coverLoaded = state.coverLoaded;
    result.coverFailed = state.coverFailed;
    result.placeholderCount = state.placeholderCount;
    result.coverQueue = state.coverQueue;

    // Drive input through the real slider so the probe records input latency, then read fps.
    const slider = page.locator('input.wall-slider');
    for (const value of [120, 150, 180, 210, 240]) {
      await slider.evaluate((el, v) => {
        el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, value);
      await page.waitForTimeout(120);
    }
    await page.waitForTimeout(1500);
    const loadingReport = await page.evaluate(() => globalThis.window.__probe?.report() ?? null);
    result.fps = loadingReport?.frames?.fps ?? null;
    result.inputP50Ms = loadingReport?.inputLatency?.p50Ms ?? null;
    result.inputP95Ms = loadingReport?.inputLatency?.p95Ms ?? null;

    // Wait for the load queue to drain, then read a steady-state frame rate.
    await page.waitForFunction(
      () => (globalThis.window.__wallProbe?.coverQueue ?? 0) === 0,
      null,
      { timeout: 30_000, polling: 200 },
    ).catch(() => {});
    await page.waitForTimeout(2500);
    const settledReport = await page.evaluate(() => globalThis.window.__probe?.report() ?? null);
    result.settledFps = settledReport?.frames?.fps ?? null;

    // Direct proof of the no-cache passthrough route and its SSRF guard.
    const api = await page.evaluate(async (endpoint) => {
      const noUrl = await fetch(`${endpoint}`);
      const privateNet = await fetch(`${endpoint}?url=${encodeURIComponent('http://127.0.0.1:9/x.jpg')}`);
      const scheme = await fetch(`${endpoint}?url=${encodeURIComponent('file:///etc/passwd')}`);
      const svg = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>');
      const viaProxy = await fetch(`${endpoint}?url=${encodeURIComponent(svg)}&size=s`);
      return {
        noUrlStatus: noUrl.status,
        privateNetStatus: privateNet.status,
        schemeStatus: scheme.status,
        viaProxyStatus: viaProxy.status,
      };
    }, COVER_URL);
    result.coverApi = api;

    mkdirSync(artifactsDir, { recursive: true });
    await page.evaluate(() => globalThis.window.__wallProbe?.setAngle(0));
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(artifactsDir, 'cover-loading.png') });
    result.evidenceExists = existsSync(join(artifactsDir, 'cover-loading.png'));

    result.ok =
      result.cardCount === 2000 &&
      result.coverLoaded !== null && result.coverLoaded > 0 &&
      result.coverFailed !== null && result.coverFailed > 0 &&
      result.placeholderCount !== null && result.placeholderCount > 0 &&
      result.fps !== null && result.fps >= FPS_LIMIT &&
      result.inputP50Ms !== null && result.inputP50Ms < INPUT_LIMIT_MS &&
      result.inputP95Ms !== null && result.inputP95Ms < INPUT_LIMIT_MS &&
      api.noUrlStatus === 400 &&
      api.privateNetStatus === 400 &&
      api.schemeStatus === 400 &&
      api.viaProxyStatus === 400 &&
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
