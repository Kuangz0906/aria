import { existsSync, mkdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { chromium } from 'playwright';

process.env.MFR_WEB_PORT ??= '5294';
process.env.MFR_SERVER_PORT ??= '8894';
const {
  HEALTH_URL,
  READY_TIMEOUT_MS,
  WEB_URL,
  startDev,
  waitForHttp,
} = await import('../../../../tests/e2e/lib/run-dev.mjs');

const CHANNELS = ['chrome', 'msedge'];
const TRACK_COUNT = 2000;
const LIMIT_MS = 800;
const MIN_FPS = 55;
const REFLOW_DURATION_MIN_MS = 720;
const REFLOW_DURATION_MAX_MS = 760;
const skillDir = fileURLToPath(new URL('..', import.meta.url));
const artifactsDir = join(skillDir, 'artifacts');
const screenshotPath = join(artifactsDir, 'wall-refilter.png');
const COVER_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5276a8"/></svg>',
)}`;

const PLAYLISTS = [
  {
    id: 'qq:pl-commute',
    provider: 'qq',
    accountId: 'qq:10001',
    remoteId: 'created:qu-commute',
    name: '通勤',
    coverUrl: COVER_URL,
    trackCount: 500,
    enabled: true,
  },
  {
    id: 'netease:pl-night',
    provider: 'netease',
    accountId: 'netease:20001',
    remoteId: 'created:ne-night',
    name: '夜跑',
    coverUrl: COVER_URL,
    trackCount: 500,
    enabled: true,
  },
];

const ACCOUNTS = [
  {
    id: 'qq:10001',
    provider: 'qq',
    nickname: '测试 QQ',
    avatarUrl: COVER_URL,
    vip: true,
    status: 'ok',
    boundAt: 1,
  },
  {
    id: 'netease:20001',
    provider: 'netease',
    nickname: '测试网易云',
    avatarUrl: COVER_URL,
    vip: false,
    status: 'ok',
    boundAt: 2,
  },
];

function trackCover(index) {
  const hue = (index * 47) % 360;
  const secondary = (hue + 36) % 360;
  const label = String(index).padStart(4, '0');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop stop-color="hsl(${hue} 72% 58%)"/>` +
    `<stop offset="1" stop-color="hsl(${secondary} 64% 24%)"/>` +
    `</linearGradient></defs><rect width="128" height="128" fill="url(#g)"/>` +
    `<circle cx="${24 + (index % 5) * 20}" cy="${30 + (index % 3) * 16}" r="24" ` +
    `fill="rgb(255 255 255 / 0.16)"/>` +
    `<path d="M0 96L128 48V128H0Z" fill="rgb(0 0 0 / 0.2)"/>` +
    `<text x="12" y="112" font-family="Arial, sans-serif" font-size="18" ` +
    `font-weight="700" fill="white">${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function buildTracks() {
  return Array.from({ length: TRACK_COUNT }, (_, index) => {
    const provider = index % 2 === 0 ? 'qq' : 'netease';
    const playlistIds =
      index % 4 === 0
        ? ['qq:pl-commute']
        : index % 4 === 1
          ? ['netease:pl-night']
          : [];
    const playlistOrders = Object.fromEntries(playlistIds.map((id) => [id, index]));
    return {
      id: `${provider}:track-${String(index).padStart(4, '0')}`,
      provider,
      accountId: provider === 'qq' ? 'qq:10001' : 'netease:20001',
      remoteId: `track-${index}`,
      name: `曲目 ${String(TRACK_COUNT - index).padStart(4, '0')}`,
      artists: [provider === 'qq' ? '甲' : '乙'],
      album: '筛选测试',
      coverUrl: trackCover(index),
      durationMs: 180_000,
      playable: index % 31 !== 0,
      playlistIds,
      order: index,
      playlistOrders,
    };
  });
}

function matchesFilter(track, filter) {
  if (filter.kind === 'all') return true;
  if (filter.kind === 'platform') return track.provider === filter.platform;
  return track.playlistIds.includes(filter.playlistId);
}

function expectedTracks(tracks, filter, sort, hideUnplayable) {
  const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
  const playlistRank = new Map(PLAYLISTS.map((playlist, index) => [playlist.id, index]));
  const rows = [];
  for (let index = 0; index < tracks.length; index += 1) {
    const track = tracks[index];
    if (!matchesFilter(track, filter)) continue;
    if (hideUnplayable && !track.playable) continue;
    let group = Number.POSITIVE_INFINITY;
    let order = Number.POSITIVE_INFINITY;
    if (sort === 'playlist') {
      if (filter.kind === 'playlist') {
        order = track.playlistOrders[filter.playlistId] ?? Number.POSITIVE_INFINITY;
      } else {
        for (const playlist of PLAYLISTS) {
          if (!track.playlistIds.includes(playlist.id)) continue;
          group = playlistRank.get(playlist.id) ?? Number.POSITIVE_INFINITY;
          order = track.playlistOrders[playlist.id] ?? Number.POSITIVE_INFINITY;
          break;
        }
      }
    }
    rows.push({ track, index, group, order });
  }
  rows.sort((left, right) => {
    if (sort === 'title') {
      const byTitle = collator.compare(left.track.name, right.track.name);
      return byTitle !== 0 ? byTitle : left.index - right.index;
    }
    if (left.group !== right.group) return left.group < right.group ? -1 : 1;
    if (left.order !== right.order) return left.order < right.order ? -1 : 1;
    return left.index - right.index;
  });
  return rows.map((row) => row.track);
}

function expectedCardCount(trackCount) {
  const columns = Math.max(24, Math.ceil(trackCount / 5));
  return columns * 5;
}

function isNoise(text, url) {
  if (url.endsWith('/favicon.ico')) return true;
  if (text.includes('fake.invalid') || url.includes('fake.invalid')) return true;
  return false;
}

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

async function triggerAndWait(page, action, expected, expectedQueueLength) {
  return await page.evaluate(
    async ({ actionInput, expectedCount, expectedFirst, expectedLast, expectedQueue }) => {
      const probe = globalThis.window.__wallProbe;
      if (probe === undefined) throw new Error('__wallProbe missing before action');
      if (probe.reflowing) throw new Error('previous reflow still active');

      const startedAt = performance.now();
      if (actionInput.kind === 'filter') {
        const select = document.querySelector('select[aria-label="筛选曲库"]');
        if (!(select instanceof HTMLSelectElement)) throw new Error('filter select missing');
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
        if (setter === undefined) throw new Error('select value setter missing');
        setter.call(select, actionInput.value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (actionInput.kind === 'sort') {
        const buttons = [...document.querySelectorAll('[role="group"][aria-label="排序方式"] button')];
        const button = buttons.find((item) => item.textContent?.trim() === actionInput.label);
        if (!(button instanceof HTMLButtonElement)) throw new Error(`sort button missing: ${actionInput.label}`);
        button.click();
      } else if (actionInput.kind === 'hide') {
        const checkbox = document.querySelector(
          'input[type="checkbox"][aria-label="隐藏不可播放歌曲"]',
        );
        if (!(checkbox instanceof HTMLInputElement)) throw new Error('hide checkbox missing');
        checkbox.click();
      } else {
        throw new Error(`unknown action: ${actionInput.kind}`);
      }

      const activeFrameTimes = [];
      let sawReflow = false;
      let heroLoadedDuringReflow = false;
      let reflowCoverState = null;
      let lastReflowCoverState = null;
      let coverBulkStayedPaused = true;
      const deadline = startedAt + 5000;
      while (performance.now() < deadline) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const wall = globalThis.window.__wallProbe;
        if (wall === undefined) continue;
        const now = performance.now();
        if (wall.reflowing) {
          sawReflow = true;
          if (wall.heroCoverIndex !== null) heroLoadedDuringReflow = true;
          const coverState = {
            cardCount: wall.cardCount,
            coverLoaded: wall.coverLoaded,
            placeholderCount: wall.placeholderCount,
            coversRestoredOnReflow: wall.coversRestoredOnReflow,
            focusCoverAvailable: wall.focusCoverAvailable,
          };
          if (reflowCoverState === null) {
            reflowCoverState = coverState;
          } else if (lastReflowCoverState !== null) {
            if (
              coverState.cardCount !== reflowCoverState.cardCount ||
              coverState.coversRestoredOnReflow !== reflowCoverState.coversRestoredOnReflow ||
              coverState.coverLoaded < lastReflowCoverState.coverLoaded ||
              coverState.coverLoaded > reflowCoverState.coverLoaded + 1 ||
              coverState.placeholderCount !==
                coverState.cardCount - coverState.coverLoaded ||
              (lastReflowCoverState.focusCoverAvailable === true &&
                coverState.focusCoverAvailable === false)
            ) {
              coverBulkStayedPaused = false;
            }
          }
          lastReflowCoverState = coverState;
          activeFrameTimes.push(now);
        }
        const trackIds = wall.trackIds;
        const states = globalThis.window.__refilterPlaybackStates ?? [];
        const latestPlayback = states.at(-1) ?? null;
        const idsMatch =
          trackIds.length === expectedCount &&
          trackIds[0] === expectedFirst &&
          trackIds.at(-1) === expectedLast;
        if (
          sawReflow &&
          !wall.reflowing &&
          wall.reflowProgress === 1 &&
            wall.focusOutlined === true &&
            wall.focusIndex >= 0 &&
            wall.focusIndex < trackIds.length &&
          idsMatch &&
          latestPlayback?.queueLength === expectedQueue
        ) {
          activeFrameTimes.push(now);
          const visibleLabels = [...document.querySelectorAll('.wall-card-label')].filter(
            (element) => element instanceof HTMLElement && element.style.display !== 'none',
          );
          return {
            wallMs: now - startedAt,
            sawReflow,
            heroLoadedDuringReflow,
            reflowCoverState,
            lastReflowCoverState,
            coverBulkStayedPaused,
            activeFrameTimes,
            probe: {
              buildMs: wall.buildMs,
              trackCount: wall.trackCount,
              cardCount: wall.cardCount,
              fillCount: wall.fillCount,
              labelCount: wall.labelCount,
              trackIds: [...wall.trackIds],
              reflowing: wall.reflowing,
              reflowProgress: wall.reflowProgress,
              lastReflowMs: wall.lastReflowMs,
              reflowDurationMs: wall.reflowDurationMs,
              reflowFrames: wall.reflowFrames,
              coversRestoredOnReflow: wall.coversRestoredOnReflow,
              coverLoaded: wall.coverLoaded,
              placeholderCount: wall.placeholderCount,
              focusIndex: wall.focusIndex,
              focusOutlined: wall.focusOutlined,
            },
            visibleTrackIds: visibleLabels.map((element) => element.dataset.trackId ?? null),
            playback: latestPlayback,
          };
        }
      }
      const wall = globalThis.window.__wallProbe;
      const states = globalThis.window.__refilterPlaybackStates ?? [];
      const latestPlayback = states.at(-1) ?? null;
      throw new Error(
        `action timed out: ${JSON.stringify({
          actionInput,
          sawReflow,
          reflowing: wall?.reflowing,
          progress: wall?.reflowProgress,
          trackCount: wall?.trackCount,
          expectedCount,
          actualFirst: wall?.trackIds?.[0] ?? null,
          expectedFirst,
          actualLast: wall?.trackIds?.at(-1) ?? null,
          expectedLast,
          queueLength: latestPlayback?.queueLength ?? null,
          expectedQueue,
          lastReflowMs: wall?.lastReflowMs,
          reflowFrames: wall?.reflowFrames,
        })}`,
      );
    },
    {
      actionInput: action,
      expectedCount: expected.length,
      expectedFirst: expected[0] ?? null,
      expectedLast: expected.at(-1) ?? null,
      expectedQueue: expectedQueueLength,
    },
  );
}

async function main() {
  const tracks = buildTracks();
  const trackById = new Map(tracks.map((track) => [track.id, track]));
  const playlistIds = PLAYLISTS.map((playlist) => playlist.id);
  const result = {
    ok: false,
    scenario: 'wall-refilter',
    trackCount: TRACK_COUNT,
    playlistIds,
    defaults: null,
    initial: null,
    actions: [],
    maxWallMs: null,
    maxLastReflowMs: null,
    reflowDurationRange: [REFLOW_DURATION_MIN_MS, REFLOW_DURATION_MAX_MS],
    minFps: null,
    minProbeFps: null,
    consoleErrors: [],
    evidence: ['artifacts/wall-refilter.png'],
    evidenceExists: false,
    reasons: [],
  };
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-wall-refilter-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir, MFR_DEV_FAKE_LOGIN: '1' } });
  let browser = null;
  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    const [webReady, healthReady] = await Promise.all([
      waitForHttp(WEB_URL, { deadline, child: dev.child }),
      waitForHttp(HEALTH_URL, { deadline, child: dev.child }),
    ]);
    if (webReady === null || healthReady === null) {
      throw new Error('dev server did not become ready');
    }

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const url = message.location()?.url ?? '';
      if (isNoise(message.text(), url)) return;
      result.consoleErrors.push(`${message.text()} ${url}`);
    });
    page.on('pageerror', (error) => result.consoleErrors.push(error.message));
    await page.addInitScript(() => {
      globalThis.window.__refilterPlaybackStates = [];
      globalThis.window.addEventListener('playback:state', (event) => {
        if (!(event instanceof CustomEvent)) return;
        globalThis.window.__refilterPlaybackStates.push({
          ...event.detail,
          at: performance.now(),
        });
      });
    });
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/accounts') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ accounts: ACCOUNTS }),
        });
        return;
      }
      if (path === '/api/playlists') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ playlists: PLAYLISTS }),
        });
        return;
      }
      if (path === '/api/library') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ playlists: PLAYLISTS, tracks, updatedAt: 1 }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto(WEB_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => globalThis.document.querySelector('#server-status')?.textContent?.trim() === '本地服务已连接',
      null,
      { timeout: 20_000, polling: 50 },
    );
    await page.locator('select[aria-label="筛选曲库"]').waitFor({ state: 'visible', timeout: 10_000 });

    await page.waitForFunction(
      () => (globalThis.window.__wallProbe?.coverLoaded ?? 0) >= 190,
      null,
      { timeout: 15_000, polling: 25 },
    );

    const initialExpected = expectedTracks(tracks, { kind: 'all' }, 'playlist', true);
    const initialQueue = initialExpected.filter((track) => track.playable).length;
    await page.waitForFunction(
      ({ count, queueLength }) => {
        const wall = globalThis.window.__wallProbe;
        const states = globalThis.window.__refilterPlaybackStates ?? [];
        return (
          wall !== undefined &&
          wall.trackIds.length === count &&
          wall.reflowing === false &&
          wall.reflowProgress === 1 &&
          wall.lastReflowMs > 0 &&
          states.at(-1)?.queueLength === queueLength
        );
      },
      { count: initialExpected.length, queueLength: initialQueue },
      { timeout: 15_000, polling: 25 },
    );
    const initialSnapshot = await page.evaluate(() => {
      const wall = globalThis.window.__wallProbe;
      const states = globalThis.window.__refilterPlaybackStates ?? [];
      return {
        trackIds: [...(wall?.trackIds ?? [])],
        buildMs: wall?.buildMs ?? null,
        lastReflowMs: wall?.lastReflowMs ?? null,
        reflowDurationMs: wall?.reflowDurationMs ?? null,
        reflowFrames: wall?.reflowFrames ?? null,
        playback: states.at(-1) ?? null,
      };
    });
    result.initial = {
      trackCount: initialSnapshot.trackIds.length,
      buildMs: initialSnapshot.buildMs,
      lastReflowMs: initialSnapshot.lastReflowMs,
      reflowDurationMs: initialSnapshot.reflowDurationMs,
      reflowFrames: initialSnapshot.reflowFrames,
      playback: initialSnapshot.playback,
    };
    result.defaults = await page.evaluate(() => {
      const select = document.querySelector('select[aria-label="筛选曲库"]');
      const buttons = [...document.querySelectorAll('[role="group"][aria-label="排序方式"] button')];
      const checkbox = document.querySelector(
        'input[type="checkbox"][aria-label="隐藏不可播放歌曲"]',
      );
      return {
        filter: select instanceof HTMLSelectElement ? select.value : null,
        options: select instanceof HTMLSelectElement
          ? [...select.options].map((option) => ({ value: option.value, label: option.textContent }))
          : [],
        sort: buttons.find((button) => button.getAttribute('aria-pressed') === 'true')?.textContent?.trim() ?? null,
        hideUnplayable: checkbox instanceof HTMLInputElement ? checkbox.checked : null,
      };
    });

    const steps = [
      { name: 'qq-platform', action: { kind: 'filter', value: 'platform:qq' }, filter: { kind: 'platform', platform: 'qq' }, sort: 'playlist', hide: true },
      { name: 'netease-platform', action: { kind: 'filter', value: 'platform:netease' }, filter: { kind: 'platform', platform: 'netease' }, sort: 'playlist', hide: true },
      { name: 'qq-playlist', action: { kind: 'filter', value: 'playlist:qq:pl-commute' }, filter: { kind: 'playlist', playlistId: 'qq:pl-commute' }, sort: 'playlist', hide: true },
      { name: 'netease-playlist', action: { kind: 'filter', value: 'playlist:netease:pl-night' }, filter: { kind: 'playlist', playlistId: 'netease:pl-night' }, sort: 'playlist', hide: true },
      { name: 'sort-title', action: { kind: 'sort', label: '按歌名' }, filter: { kind: 'playlist', playlistId: 'netease:pl-night' }, sort: 'title', hide: true },
      { name: 'sort-playlist', action: { kind: 'sort', label: '按歌单' }, filter: { kind: 'playlist', playlistId: 'netease:pl-night' }, sort: 'playlist', hide: true },
      { name: 'show-unplayable', action: { kind: 'hide' }, filter: { kind: 'playlist', playlistId: 'netease:pl-night' }, sort: 'playlist', hide: false },
      { name: 'hide-unplayable', action: { kind: 'hide' }, filter: { kind: 'playlist', playlistId: 'netease:pl-night' }, sort: 'playlist', hide: true },
      { name: 'all-playlists', action: { kind: 'filter', value: 'all' }, filter: { kind: 'all' }, sort: 'playlist', hide: true },
      { name: 'all-title', action: { kind: 'sort', label: '按歌名' }, filter: { kind: 'all' }, sort: 'title', hide: true },
      { name: 'playlist-title-final', action: { kind: 'filter', value: 'playlist:qq:pl-commute' }, filter: { kind: 'playlist', playlistId: 'qq:pl-commute' }, sort: 'title', hide: true },
    ];

    for (const step of steps) {
      const selected = expectedTracks(tracks, step.filter, step.sort, step.hide);
      const expectedIds = selected.map((track) => track.id);
      const queueLength = selected.filter((track) => track.playable).length;
      const observed = await triggerAndWait(page, step.action, expectedIds, queueLength);
      const expectedSet = new Set(expectedIds);
      const exactTrackIds =
        observed.probe.trackIds.length === expectedIds.length &&
        observed.probe.trackIds.every((id, index) => id === expectedIds[index]);
      const cardCount = expectedCardCount(expectedIds.length);
      const exactLayout =
        observed.probe.trackCount === expectedIds.length &&
        observed.probe.cardCount === cardCount &&
        observed.probe.fillCount === cardCount - expectedIds.length;
      const visibleIdsValid =
        observed.visibleTrackIds.length > 0 &&
        observed.visibleTrackIds.every((id) => id !== null && expectedSet.has(id));
      const queueSynced =
        observed.playback?.queueLength === queueLength &&
        observed.playback?.status === 'idle' &&
        observed.playback?.trackId === null;
      const durations =
        observed.probe.reflowDurationMs >= REFLOW_DURATION_MIN_MS &&
        observed.probe.reflowDurationMs <= REFLOW_DURATION_MAX_MS &&
        observed.probe.lastReflowMs > 0 &&
        observed.probe.lastReflowMs <= LIMIT_MS &&
        observed.wallMs <= LIMIT_MS;
      const activeSpanMs =
        observed.activeFrameTimes.length >= 2
          ? observed.activeFrameTimes.at(-1) - observed.activeFrameTimes[0]
          : 0;
      const fps =
        activeSpanMs > 0
          ? ((observed.activeFrameTimes.length - 1) * 1000) / activeSpanMs
          : 0;
      const probeAnimationMs = Math.max(1, observed.probe.lastReflowMs - observed.probe.buildMs);
      const probeFps =
        (observed.probe.reflowFrames * 1000) / probeAnimationMs;
      const heroPaused = !observed.heroLoadedDuringReflow;
      const coverContinuity =
        observed.reflowCoverState !== null &&
        observed.lastReflowCoverState !== null &&
        observed.reflowCoverState.coversRestoredOnReflow > 0 &&
        observed.reflowCoverState.coverLoaded -
          observed.reflowCoverState.coversRestoredOnReflow <=
          1 &&
        observed.lastReflowCoverState.coverLoaded -
          observed.lastReflowCoverState.coversRestoredOnReflow <=
          1 &&
        observed.lastReflowCoverState.coverLoaded >=
          observed.reflowCoverState.coverLoaded &&
        observed.lastReflowCoverState.coverLoaded <=
          observed.reflowCoverState.coverLoaded + 1 &&
        observed.lastReflowCoverState.placeholderCount ===
          observed.lastReflowCoverState.cardCount -
            observed.lastReflowCoverState.coverLoaded &&
        observed.lastReflowCoverState.focusCoverAvailable === true &&
        observed.coverBulkStayedPaused;
      const frameCountValid = observed.probe.reflowFrames > 0;
      const focusPresent =
        observed.probe.focusOutlined === true &&
        observed.probe.focusIndex >= 0 &&
        observed.probe.focusIndex < expectedIds.length;
      const expectedFirst = expectedIds[0];
      const expectedLast = expectedIds.at(-1);
      const idsMatched =
        expectedIds.length === 0 || (expectedFirst !== undefined && expectedLast !== undefined);
      const ok =
        idsMatched &&
        exactTrackIds &&
        exactLayout &&
        visibleIdsValid &&
        queueSynced &&
        durations &&
        heroPaused &&
        coverContinuity &&
        frameCountValid &&
        focusPresent &&
        fps >= MIN_FPS &&
        probeFps >= MIN_FPS;
      const record = {
        name: step.name,
        filter: step.filter,
        sort: step.sort,
        hideUnplayable: step.hide,
        expectedTracks: expectedIds.length,
        expectedQueue: queueLength,
        wallMs: Math.round(observed.wallMs * 10) / 10,
        lastReflowMs: observed.probe.lastReflowMs,
        reflowDurationMs: observed.probe.reflowDurationMs,
        reflowFrames: observed.probe.reflowFrames,
        buildMs: Math.round(observed.probe.buildMs * 10) / 10,
        fps: Math.round(fps * 100) / 100,
        probeFps: Math.round(probeFps * 100) / 100,
        visibleLabels: observed.visibleTrackIds.length,
        exactTrackIds,
        exactLayout,
        visibleIdsValid,
        queueSynced,
        durations,
        heroPaused,
        coverContinuity,
        coversRestoredOnReflow: observed.reflowCoverState?.coversRestoredOnReflow ?? 0,
        focusCoverAvailable: observed.lastReflowCoverState?.focusCoverAvailable ?? false,
        coverLoadedAtReflowStart: observed.reflowCoverState?.coverLoaded ?? 0,
        coverLoadedAtReflowEnd: observed.lastReflowCoverState?.coverLoaded ?? 0,
        placeholderCountAtReflowEnd: observed.lastReflowCoverState?.placeholderCount ?? 0,
        coverBulkStayedPaused: observed.coverBulkStayedPaused,
        frameCountValid,
        focusPresent,
        ok,
      };
      if (!ok) {
        result.reasons.push(`step failed: ${step.name}`);
      }
      result.actions.push(record);
      result.maxWallMs = Math.max(result.maxWallMs ?? 0, observed.wallMs);
      result.maxLastReflowMs = Math.max(result.maxLastReflowMs ?? 0, observed.probe.lastReflowMs);
      result.minFps = Math.min(result.minFps ?? Number.POSITIVE_INFINITY, fps);
      result.minProbeFps = Math.min(result.minProbeFps ?? Number.POSITIVE_INFINITY, probeFps);
    }

    mkdirSync(artifactsDir, { recursive: true });
    await page.waitForFunction(
      () => (globalThis.window.__wallProbe?.coverLoaded ?? 0) >= 6,
      null,
      { timeout: 5000, polling: 25 },
    );
    await page.waitForTimeout(1200);
    await page.screenshot({ path: screenshotPath });
    result.evidenceExists = existsSync(screenshotPath);

    const initialIdsMatch =
      initialSnapshot.trackIds.length === initialExpected.length &&
      initialSnapshot.trackIds.every((id, index) => id === initialExpected[index].id);
    const defaultOk =
      result.defaults.filter === 'all' &&
      result.defaults.sort === '按歌单' &&
      result.defaults.hideUnplayable === true &&
      result.defaults.options.some((option) => option.value === 'all') &&
      result.defaults.options.some((option) => option.value === 'platform:qq') &&
      result.defaults.options.some((option) => option.value === 'platform:netease') &&
      result.defaults.options.some((option) => option.value === 'playlist:qq:pl-commute') &&
      result.defaults.options.some((option) => option.value === 'playlist:netease:pl-night');
    const queueCovered = result.actions.every((action) => action.queueSynced);
    const noUnplayableByDefault =
      initialSnapshot.trackIds.every((id) => trackById.get(id)?.playable === true) &&
      result.actions
        .filter((action) => action.hideUnplayable)
        .every((action) => action.exactTrackIds);
    if (!initialIdsMatch) result.reasons.push('initial track ids do not match selector');
    if (!defaultOk) result.reasons.push('default controls/options are incorrect');
    if (!queueCovered) result.reasons.push('playback queue did not follow scope');
    if (!noUnplayableByDefault) result.reasons.push('unplayable tracks present while hidden');
    if (result.maxWallMs !== null && result.maxWallMs > LIMIT_MS) {
      result.reasons.push(`wall time exceeded: ${result.maxWallMs}`);
    }
    if (result.consoleErrors.length > 0) result.reasons.push('console errors observed');
    if (!result.evidenceExists) result.reasons.push('screenshot missing');
    result.ok = result.reasons.length === 0;
  } catch (error) {
    result.reasons.push(error instanceof Error ? error.message : String(error));
    result.ok = false;
  } finally {
    if (browser !== null) await browser.close();
    dev.stop();
    await rm(dataDir, { recursive: true, force: true });
  }
  console.log(JSON.stringify(result));
  process.exitCode = result.ok ? 0 : 1;
}

await main();
