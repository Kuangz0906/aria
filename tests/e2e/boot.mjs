import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { HEALTH_URL, READY_TIMEOUT_MS, WEB_URL, startDev, waitForHttp } from './lib/run-dev.mjs';

const CONNECTED_TEXT = '本地服务已连接';
const STATUS_TIMEOUT_MS = 15_000;
const SAMPLE_MS = 3000;
const MIN_FRAMES = 30;
const CHANNELS = ['chrome', 'msedge'];

async function launchBrowser() {
  let lastError;
  for (const channel of CHANNELS) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`no Playwright browser channel launched: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

function bootFieldsPresent(boot) {
  if (boot === null || typeof boot !== 'object') return false;
  return ['moduleLoadMs', 'domContentLoadedMs', 'loadEventMs'].every(
    (key) => Number.isFinite(boot[key]) && boot[key] > 0,
  );
}

async function main() {
  const dev = startDev();
  const result = { ok: false, interactiveMs: null, frames: null, inputLatency: null, boot: null };
  let browser;

  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    const [webReady, healthReady] = await Promise.all([
      waitForHttp(WEB_URL, { deadline, child: dev.child }),
      waitForHttp(HEALTH_URL, { deadline, child: dev.child }),
    ]);
    if (webReady === null || healthReady === null) throw new Error('dev server did not become ready');

    browser = await launchBrowser();
    const page = await browser.newPage();
    await page.goto(`${WEB_URL}?probe=1`, { waitUntil: 'commit' });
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
    result.interactiveMs = Math.round(await page.evaluate(() => globalThis.__interactiveMs));

    for (const [x, y] of [[200, 200], [400, 300], [600, 400], [800, 500], [1000, 600]]) {
      await page.mouse.move(x, y);
      await sleep(40);
    }

    await sleep(SAMPLE_MS);
    const report = await page.evaluate(() => globalThis.__probe?.report() ?? null);
    if (report === null) throw new Error('window.__probe is missing');
    result.frames = report.frames;
    result.inputLatency = report.inputLatency;
    result.boot = report.boot;
    result.ok =
      report.frames.count >= MIN_FRAMES &&
      report.frames.fps > 0 &&
      report.inputLatency.samples > 0 &&
      bootFieldsPresent(report.boot);
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
  } finally {
    if (browser !== undefined) {
      await browser.close().catch(() => {});
    }
    dev.stop();
  }

  return result;
}

const result = await main();
process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1));
