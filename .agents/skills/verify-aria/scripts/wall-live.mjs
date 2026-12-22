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
const CONNECTED_TEXT = '本地服务已连接';
const STATUS_TIMEOUT_MS = 15_000;
const skillDir = fileURLToPath(new URL('..', import.meta.url));
const artifactsDir = join(skillDir, 'artifacts');
const guideScreenshotPath = join(artifactsDir, 'wall-live-guide.png');
const liveScreenshotPath = join(artifactsDir, 'wall-live.png');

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
  if (text.includes('fake.invalid') || url.includes('fake.invalid')) return true;
  if (url.includes('/api/cover') && text.includes('502')) return true;
  return false;
}

async function run() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-wall-live-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir, MFR_DEV_FAKE_LOGIN: '1' } });
  const result = {
    ok: false,
    guideVisible: false,
    guideLabel: null,
    guideOpensBind: false,
    initialTrackCount: null,
    initialFillCount: null,
    initialCardCount: null,
    initialLabelCount: null,
    modalClosedAfterLogin: false,
    guideHiddenAfterBind: false,
    drawerAutoOpened: false,
    totalText: null,
    libraryTracks: null,
    wallTrackCount: null,
    wallFillCount: null,
    wallCardCount: null,
    labelsVisible: null,
    labelTitle: null,
    labelArtist: null,
    badgeAbsent: false,
    labelEllipsis: false,
    labelGradient: false,
    labelHierarchy: false,
    titleMatchesLibrary: false,
    consoleErrors: [],
    evidence: ['artifacts/wall-live-guide.png', 'artifacts/wall-live.png'],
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
    await page.goto(WEB_URL, { waitUntil: 'commit' });
    await page.waitForFunction(
      (expected) => globalThis.document.querySelector('#server-status')?.textContent?.trim() === expected,
      CONNECTED_TEXT,
      { timeout: STATUS_TIMEOUT_MS, polling: 50 },
    );

    const guide = page.locator('button.wall-guide');
    await guide.waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForFunction(
      () => {
        const wall = globalThis.window.__wallProbe;
        return wall !== undefined && wall.cardCount === 120 && wall.fillCount === 120;
      },
      null,
      { timeout: 10_000, polling: 50 },
    );
    result.guideVisible = await guide.isVisible();
    result.guideLabel = await guide.getAttribute('aria-label');
    const initial = await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      return {
        trackCount: wall?.trackCount ?? null,
        fillCount: wall?.fillCount ?? null,
        cardCount: wall?.cardCount ?? null,
        labelCount: wall?.labelCount ?? null,
      };
    });
    result.initialTrackCount = initial.trackCount;
    result.initialFillCount = initial.fillCount;
    result.initialCardCount = initial.cardCount;
    result.initialLabelCount = initial.labelCount;

    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: guideScreenshotPath });

    await guide.click();
    const modal = page.locator('.bind-modal');
    await modal.waitFor({ state: 'visible', timeout: 5000 });
    const qqButton = page.locator('button.bind-platform', { hasText: 'QQ 音乐' });
    await qqButton.waitFor({ state: 'visible', timeout: 5000 });
    result.guideOpensBind = true;

    await qqButton.click();
    await page.waitForFunction(
      () => {
        const img = globalThis.document.querySelector('img[data-qr="visible"]');
        return img instanceof globalThis.HTMLImageElement && img.complete && img.naturalWidth > 0;
      },
      null,
      { timeout: 5000, polling: 20 },
    );
    await modal.waitFor({ state: 'detached', timeout: 20_000 });
    result.modalClosedAfterLogin = true;
    await page.locator('.playlist-drawer').waitFor({ state: 'visible', timeout: 10_000 });
    result.drawerAutoOpened = true;
    result.guideHiddenAfterBind = (await page.locator('button.wall-guide').count()) === 0;

    const checkbox = page.locator('input[type="checkbox"][data-playlist-id="qq:pl-commute"]');
    await checkbox.waitFor({ state: 'visible', timeout: 10_000 });
    await checkbox.check();
    await page.locator('button.confirm-import').click();
    const total = page.locator('[data-total]');
    await total.waitFor({ state: 'visible', timeout: 20_000 });
    result.totalText = (await total.textContent())?.trim() ?? null;

    await page.waitForFunction(
      () => {
        const wall = globalThis.window.__wallProbe;
        return wall !== undefined && wall.trackCount === 2 && wall.reflowing === false;
      },
      null,
      { timeout: 10_000, polling: 50 },
    );
    const libraryTracks = await page.evaluate(async () => {
      const res = await fetch('/api/library');
      const body = await res.json();
      return body.tracks.map((track) => ({
        name: track.name,
        artists: track.artists,
        playable: track.playable,
      }));
    });
    result.libraryTracks = libraryTracks.length;
    const expectedWallTracks = libraryTracks.filter((track) => track.playable).length;

    await page.locator('button[aria-label="关闭歌单面板"]').click();
    await page.locator('.playlist-drawer').waitFor({ state: 'detached', timeout: 5000 });
    await page.waitForFunction(
      () => {
        const wall = globalThis.window.__wallProbe;
        if (wall === undefined || wall.labelCount <= 0) return false;
        const labels = [...globalThis.document.querySelectorAll('.wall-card-label')];
        return labels.some((label) => label instanceof HTMLElement && label.style.display !== 'none');
      },
      null,
      { timeout: 10_000, polling: 50 },
    );
    await page.waitForTimeout(500);
    await page.evaluate(() => globalThis.window.__wallProbe?.setAngle(0));
    await page.waitForTimeout(300);

    const wall = await page.evaluate(() => {
      const probe = globalThis.window.__wallProbe;
      const visible = [...globalThis.document.querySelectorAll('.wall-card-label')].filter(
        (el) => el instanceof HTMLElement && el.style.display !== 'none',
      );
      const sample = visible[0] ?? null;
      if (!(sample instanceof HTMLElement)) {
        return {
          trackCount: probe?.trackCount ?? null,
          fillCount: probe?.fillCount ?? null,
          cardCount: probe?.cardCount ?? null,
          labelCount: probe?.labelCount ?? null,
          labelsVisible: 0,
        };
      }
      const title = sample.querySelector('.wall-card-label__title');
      const artist = sample.querySelector('.wall-card-label__artist');
      const style = globalThis.getComputedStyle(sample);
      const titleStyle = title instanceof HTMLElement ? globalThis.getComputedStyle(title) : null;
      const artistStyle = artist instanceof HTMLElement ? globalThis.getComputedStyle(artist) : null;
      const titleSize = titleStyle === null ? 0 : Number.parseFloat(titleStyle.fontSize);
      const artistSize = artistStyle === null ? 0 : Number.parseFloat(artistStyle.fontSize);
      return {
        trackCount: probe?.trackCount ?? null,
        fillCount: probe?.fillCount ?? null,
        cardCount: probe?.cardCount ?? null,
        labelCount: probe?.labelCount ?? null,
        labelsVisible: visible.length,
        title: title?.textContent ?? null,
        artist: artist?.textContent ?? null,
        badgeAbsent: globalThis.document.querySelector('.wall-card-label__badge') === null,
        ellipsis: titleStyle?.textOverflow === 'ellipsis' && titleStyle.whiteSpace === 'nowrap',
        gradient: style.backgroundImage.includes('linear-gradient'),
        hierarchy:
          titleStyle !== null &&
          artistStyle !== null &&
          titleSize >= artistSize * 1.4 &&
          Number(titleStyle.fontWeight) >= 600 &&
          Number(artistStyle.fontWeight) <= 500 &&
          Number.parseFloat(artistStyle.letterSpacing) > 0,
      };
    });
    result.wallTrackCount = wall.trackCount;
    result.wallFillCount = wall.fillCount;
    result.wallCardCount = wall.cardCount;
    result.labelsVisible = wall.labelsVisible;
    result.labelTitle = wall.title ?? null;
    result.labelArtist = wall.artist ?? null;
    result.badgeAbsent = wall.badgeAbsent === true;
    result.labelEllipsis = wall.ellipsis === true;
    result.labelGradient = wall.gradient === true;
    result.labelHierarchy = wall.hierarchy === true;
    result.titleMatchesLibrary =
      typeof wall.title === 'string' && libraryTracks.some((track) => track.name === wall.title);

    await page.screenshot({ path: liveScreenshotPath });

    result.ok =
      result.guideVisible &&
      result.guideLabel === '绑定音乐账号' &&
      result.guideOpensBind &&
      result.initialTrackCount === 0 &&
      result.initialFillCount === 120 &&
      result.initialCardCount === 120 &&
      result.initialLabelCount === 0 &&
      result.modalClosedAfterLogin &&
      result.guideHiddenAfterBind &&
      result.drawerAutoOpened &&
      result.totalText === '曲库共 3 首' &&
      result.libraryTracks === 3 &&
      result.wallTrackCount === expectedWallTracks &&
      result.wallFillCount === 120 - expectedWallTracks &&
      result.wallCardCount === 120 &&
      result.labelsVisible !== null &&
      result.labelsVisible >= 1 &&
      result.labelTitle !== null &&
      result.labelArtist !== null &&
      result.badgeAbsent &&
      result.labelEllipsis &&
      result.labelGradient &&
      result.labelHierarchy &&
      result.titleMatchesLibrary &&
      result.consoleErrors.length === 0 &&
      existsSync(guideScreenshotPath) &&
      existsSync(liveScreenshotPath);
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
