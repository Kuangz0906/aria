import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { HEALTH_URL, READY_TIMEOUT_MS, WEB_URL, startDev, waitForHttp } from './lib/run-dev.mjs';

const CONNECTED_TEXT = '本地服务已连接';
const STATUS_TIMEOUT_MS = 15_000;
const SAMPLE_MS = 3000;
const ROUND_COUNT = 3;
const MAX_DROP_PCT = 5;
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

async function openConnected(browser, url) {
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: 'commit' });
  await page.waitForFunction(
    (expected) => {
      const el = globalThis.document.querySelector('#server-status');
      return el !== null && el.textContent?.trim() === expected;
    },
    CONNECTED_TEXT,
    { timeout: STATUS_TIMEOUT_MS, polling: 50 },
  );
  return page;
}

async function measureBaselineFps(browser) {
  const page = await openConnected(browser, WEB_URL);
  try {
    return await page.evaluate(
      (windowMs) =>
        new Promise((resolve) => {
          const durations = [];
          let last = null;
          const startedAt = globalThis.performance.now();
          const tick = (now) => {
            if (now - startedAt >= windowMs) {
              const mean =
                durations.length === 0
                  ? 0
                  : durations.reduce((sum, value) => sum + value, 0) / durations.length;
              resolve(mean > 0 ? 1000 / mean : 0);
              return;
            }
            if (last !== null) durations.push(now - last);
            last = now;
            globalThis.requestAnimationFrame(tick);
          };
          globalThis.requestAnimationFrame(tick);
        }),
      SAMPLE_MS,
    );
  } finally {
    await page.close();
  }
}

async function measureProbeFps(browser) {
  const page = await openConnected(browser, `${WEB_URL}?probe=1`);
  try {
    await sleep(SAMPLE_MS);
    return await page.evaluate(() => globalThis.__probe?.report().frames.fps ?? 0);
  } finally {
    await page.close();
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

async function main() {
  const dev = startDev();
  const result = { ok: false, rounds: [], medianDropPct: null };
  let browser;

  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    const [webReady, healthReady] = await Promise.all([
      waitForHttp(WEB_URL, { deadline, child: dev.child }),
      waitForHttp(HEALTH_URL, { deadline, child: dev.child }),
    ]);
    if (webReady === null || healthReady === null) throw new Error('dev server did not become ready');

    browser = await launchBrowser();
    for (let index = 0; index < ROUND_COUNT; index += 1) {
      let baselineFps;
      let probeFps;
      if (index % 2 === 0) {
        baselineFps = await measureBaselineFps(browser);
        probeFps = await measureProbeFps(browser);
      } else {
        probeFps = await measureProbeFps(browser);
        baselineFps = await measureBaselineFps(browser);
      }
      const dropPct = baselineFps > 0 ? ((baselineFps - probeFps) / baselineFps) * 100 : null;
      result.rounds.push({
        baselineFps: round2(baselineFps),
        probeFps: round2(probeFps),
        dropPct: dropPct === null ? null : round2(dropPct),
      });
    }

    const drops = result.rounds.map((round) => round.dropPct);
    const valid = drops.every((drop) => typeof drop === 'number');
    result.medianDropPct = valid ? round2(median(drops)) : null;
    result.ok = valid && result.medianDropPct <= MAX_DROP_PCT;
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
