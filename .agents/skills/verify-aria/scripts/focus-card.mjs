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

function isNoise(text, url) {
  if (url.endsWith('/favicon.ico')) return true;
  if (text.includes('fake.invalid')) return true;
  if (text.includes('broken-cover') || url.includes('broken-cover')) return true;
  if (url.includes('/api/cover') && text.includes('400')) return true;
  return false;
}

async function regionLuminance(page, xRatio, yRatio, wRatio, hRatio) {
  return page.evaluate(
    ({ xRatio, yRatio, wRatio, hRatio }) => {
      const canvas = document.querySelector('.wall-host canvas');
      if (!(canvas instanceof HTMLCanvasElement)) return null;
      const scratch = document.createElement('canvas');
      scratch.width = 160;
      scratch.height = 100;
      const context = scratch.getContext('2d');
      if (context === null) return null;
      const sx = Math.floor(xRatio * canvas.width);
      const sy = Math.floor(yRatio * canvas.height);
      const sw = Math.max(1, Math.floor(wRatio * canvas.width));
      const sh = Math.max(1, Math.floor(hRatio * canvas.height));
      context.drawImage(canvas, sx, sy, sw, sh, 0, 0, scratch.width, scratch.height);
      const data = context.getImageData(0, 0, scratch.width, scratch.height).data;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) {
        sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      }
      return sum / (scratch.width * scratch.height);
    },
    { xRatio, yRatio, wRatio, hRatio },
  );
}

async function run() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-focus-card-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    focusIndex: null,
    focusTitle: null,
    focusArtist: null,
    focusTitleMatchesProbe: false,
    outlineVisible: false,
    angleFocusMoved: false,
    angleFocusAligned: false,
    progressRole: null,
    progressLabel: null,
    progressWhiteGlass: false,
    centreLuminance: null,
    flankLuminance: null,
    dimmingHolds: false,
    focusMoved: false,
    fps: null,
    fpsLimit: FPS_LIMIT,
    consoleErrors: [],
    evidence: 'artifacts/focus-card.png',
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
      () => (globalThis.window.__wallProbe?.cardCount ?? 0) === 2000,
      null,
      { timeout: 30_000, polling: 50 },
    );
    await page.waitForTimeout(2500);

    const focus = await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      return {
        focusIndex: wall?.focusIndex ?? null,
        focusTitle: wall?.focusTitle ?? null,
        focusArtist: wall?.focusArtist ?? null,
      };
    });
    result.focusIndex = focus.focusIndex;
    result.focusTitle = focus.focusTitle;
    result.focusArtist = focus.focusArtist;

    const title = (await page.locator('.focusbar__title').textContent() ?? '').trim();
    result.focusTitleMatchesProbe =
      title.length > 0 && title.includes(focus.focusTitle ?? '') && title.includes(focus.focusArtist ?? '');

    result.outlineVisible = await page.evaluate(() => globalThis.window.__wallProbe?.focusOutlined ?? false);
    result.progressRole = await page.locator('.focusbar__progress').getAttribute('role');
    result.progressLabel = await page.locator('.focusbar__progress').getAttribute('aria-label');
    result.progressWhiteGlass = await page.evaluate(() => {
      const panel = document.querySelector('.focusbar');
      const bar = document.querySelector('.focusbar__progress');
      const fill = document.querySelector('.focusbar__progress-fill');
      if (!(panel instanceof HTMLElement) || !(bar instanceof HTMLElement) || !(fill instanceof HTMLElement)) {
        return false;
      }
      const panelStyle = globalThis.getComputedStyle(panel);
      const barStyle = globalThis.getComputedStyle(bar);
      const fillStyle = globalThis.getComputedStyle(fill);
      const whiteFill =
        fillStyle.backgroundImage.includes('255, 255, 255') ||
        fillStyle.backgroundColor.startsWith('rgb(255, 255, 255');
      const glassTrack = barStyle.backgroundImage.includes('255, 255, 255');
      return (
        Number.parseFloat(barStyle.height) <= 2.5 &&
        whiteFill &&
        glassTrack &&
        panelStyle.backdropFilter.includes('blur')
      );
    });

    result.centreLuminance = await regionLuminance(page, 0.42, 0.34, 0.16, 0.32);
    result.flankLuminance = await regionLuminance(page, 0.06, 0.34, 0.16, 0.32);
    result.dimmingHolds =
      result.centreLuminance !== null &&
      result.flankLuminance !== null &&
      result.centreLuminance > result.flankLuminance * 1.15;

    const before = focus.focusIndex;
    await page.evaluate(() => globalThis.window.__wallProbe?.setFocus((globalThis.window.__wallProbe?.focusIndex ?? 0) + 1));
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => globalThis.window.__wallProbe?.focusIndex ?? null);
    result.focusMoved = after !== null && before !== null && after !== before;

    const angleBefore = await page.evaluate(() => globalThis.window.__wallProbe?.focusIndex ?? null);
    await page.evaluate(() => globalThis.window.__wallProbe?.setAngle(45));
    await page.waitForTimeout(250);
    const angleState = await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      return {
        index: wall?.focusIndex ?? null,
        angle: wall?.focusAngle ?? null,
        outlined: wall?.focusOutlined ?? false,
        title: wall?.focusTitle ?? null,
      };
    });
    result.angleFocusMoved = angleState.index !== null && angleState.index !== angleBefore;
    const twoPi = Math.PI * 2;
    const delta = ((angleState.angle - Math.PI / 4 + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
    result.angleFocusAligned =
      angleState.index !== null &&
      Math.abs(delta) < 0.02 &&
      angleState.outlined &&
      angleState.title !== null && angleState.title.length > 0;

    const report = await page.evaluate(() => globalThis.window.__probe?.report() ?? null);
    result.fps = report?.frames?.fps ?? null;

    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: join(artifactsDir, 'focus-card.png') });
    result.evidenceExists = existsSync(join(artifactsDir, 'focus-card.png'));

    result.ok =
      result.focusIndex !== null &&
      result.focusTitle !== null && result.focusTitle.length > 0 &&
      result.focusArtist !== null && result.focusArtist.length > 0 &&
      result.focusTitleMatchesProbe &&
      result.outlineVisible &&
      result.progressRole === 'progressbar' &&
      result.progressLabel === '播放进度' &&
      result.progressWhiteGlass &&
      result.dimmingHolds &&
      result.focusMoved &&
      result.angleFocusMoved &&
      result.angleFocusAligned &&
      result.fps !== null && result.fps >= FPS_LIMIT &&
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
