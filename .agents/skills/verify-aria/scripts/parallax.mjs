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
const SETTLE_MS = 500;
const STILL_THRESHOLD_RAD = 0.0005;
const skillDir = fileURLToPath(new URL('..', import.meta.url));
const artifactsDir = join(skillDir, 'artifacts');
const screenshotPath = join(artifactsDir, 'parallax.png');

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
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-parallax-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    yawFullRight: null,
    yawFullLeft: null,
    pitchFullUp: null,
    yawAtOff: null,
    pitchAtOff: null,
    maxStepRad: null,
    stillAfterMs: null,
    fps: null,
    fpsLimit: FPS_LIMIT,
    consoleErrors: [],
    evidence: 'artifacts/parallax.png',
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
        return wall !== undefined && wall.cardCount === 2000 && typeof wall.setPointer === 'function';
      },
      null,
      { timeout: 30_000, polling: 50 },
    );

    await page.waitForFunction(
      () => globalThis.window.__wallProbe.coverQueue === 0,
      null,
      { timeout: 30_000, polling: 50 },
    );
    await page.waitForTimeout(300);
    const sweep = await page.evaluate(async (settleMs) => {
      const wall = globalThis.window.__wallProbe;
      wall.setPointer({ x: -1, y: 0 });
      await new Promise((resolve) => setTimeout(resolve, settleMs));
      const angles = [];
      let frames = 0;
      let maxStep = 0;
      let previousYaw = wall.parallaxYaw;
      const startedAt = performance.now();
      await new Promise((resolve) => {
        const step = (now) => {
          const progress = Math.min((now - startedAt) / 1200, 1);
          wall.setPointer({ x: progress * 2 - 1, y: 0 });
          const yaw = wall.parallaxYaw;
          const stepSize = Math.abs(yaw - previousYaw);
          if (stepSize > maxStep) maxStep = stepSize;
          previousYaw = yaw;
          angles.push(yaw);
          frames += 1;
          if (progress >= 1) {
            resolve();
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      const elapsed = performance.now() - startedAt;
      const yawFullRight = wall.parallaxYaw;
      wall.setPointer({ x: -1, y: 1 });
      await new Promise((resolve) => setTimeout(resolve, settleMs));
      const yawFullLeft = wall.parallaxYaw;
      const pitchFullUp = wall.parallaxPitch;

      wall.setParallaxIntensity(0);
      await new Promise((resolve) => setTimeout(resolve, settleMs));
      const yawAtOff = wall.parallaxYaw;
      const pitchAtOff = wall.parallaxPitch;

      wall.setParallaxIntensity(1);
      wall.setPointer({ x: 0, y: 0 });
      await new Promise((resolve) => setTimeout(resolve, settleMs));
      const afterSettle = wall.parallaxYaw;
      await new Promise((resolve) => setTimeout(resolve, 300));
      const later = wall.parallaxYaw;

      return {
        yawFullRight,
        yawFullLeft,
        pitchFullUp,
        yawAtOff,
        pitchAtOff,
        maxStep,
        stillDelta: Math.abs(later - afterSettle),
        fps: frames / (elapsed / 1000),
      };
    }, SETTLE_MS);

    result.yawFullRight = Number(sweep.yawFullRight.toFixed(6));
    result.yawFullLeft = Number(sweep.yawFullLeft.toFixed(6));
    result.pitchFullUp = Number(sweep.pitchFullUp.toFixed(6));
    result.yawAtOff = Number(sweep.yawAtOff.toFixed(6));
    result.pitchAtOff = Number(sweep.pitchAtOff.toFixed(6));
    result.maxStepRad = Number(sweep.maxStep.toFixed(6));
    result.stillAfterMs = Number(sweep.stillDelta.toFixed(6));
    result.fps = Number(sweep.fps.toFixed(2));

    await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      wall.setParallaxIntensity(1);
      wall.setPointer({ x: 1, y: 0.4 });
    });
    await page.waitForTimeout(400);
    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: screenshotPath });

    result.ok =
      result.yawFullRight > 0.15 &&
      result.yawFullLeft < -0.15 &&
      result.pitchFullUp > 0.05 &&
      Math.abs(result.yawAtOff) < STILL_THRESHOLD_RAD &&
      Math.abs(result.pitchAtOff) < STILL_THRESHOLD_RAD &&
      result.maxStepRad < 0.02 &&
      result.stillAfterMs < STILL_THRESHOLD_RAD &&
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
