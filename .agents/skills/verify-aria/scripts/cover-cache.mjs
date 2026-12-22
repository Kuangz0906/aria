import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const skillDir = fileURLToPath(new URL('..', import.meta.url));
const artifactDir = join(skillDir, 'artifacts');
const artifactPath = join(artifactDir, 'cover-cache.json');
const SERVER_PORT = 8801;
const BASELINE_PORT = 8803;
const SERVER_BASE = `http://127.0.0.1:${SERVER_PORT}`;
const BASELINE_BASE = `http://127.0.0.1:${BASELINE_PORT}`;
const READY_TIMEOUT_MS = 30_000;
const COVER_CACHE_MAX_BYTES = 50 * 1024 * 1024;
const COVER_BYTES = 1024 * 1024;
const COVER_COUNT = 56;
const TIMING_COVER_COUNT = 8;
const TIMING_SAMPLES = 24;
const RESTART_COVER_INDEX = COVER_COUNT - 1;

const killed = new WeakSet();

function killTree(child) {
  if (!child?.pid || child.exitCode !== null || killed.has(child)) return;
  killed.add(child);
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
}

function startServer(env) {
  const logs = { text: '' };
  const child = spawn('npx tsx server/src/index.ts', {
    cwd: repoRoot,
    shell: true,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    logs.text += chunk;
  });
  child.stderr.on('data', (chunk) => {
    logs.text += chunk;
  });
  return { child, logs };
}

async function ping(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
    await res.arrayBuffer();
    return { status: res.status };
  } catch {
    return null;
  }
}

async function waitForHealth(baseUrl, child) {
  const healthUrl = `${baseUrl}/api/health`;
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return false;
    const res = await ping(healthUrl);
    if (res !== null && res.status === 200) return true;
    await sleep(150);
  }
  return false;
}

async function waitForDown(baseUrl) {
  const healthUrl = `${baseUrl}/api/health`;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if ((await ping(healthUrl)) === null) return true;
    await sleep(100);
  }
  return false;
}

function buildBasePattern() {
  const pattern = Buffer.allocUnsafe(COVER_BYTES);
  for (let offset = 0; offset < COVER_BYTES; offset += 4) {
    pattern.writeUInt32LE((offset * 2654435761) >>> 0, offset);
  }
  return pattern;
}

function buildPayload(pattern, index) {
  const payload = Buffer.from(pattern);
  for (let offset = 0; offset < 64; offset += 4) {
    payload.writeUInt32LE(index + offset, offset);
  }
  payload.writeUInt32LE(index, payload.byteLength - 4);
  return payload;
}

function startCoverSource() {
  const pattern = buildBasePattern();
  const payloads = Array.from({ length: COVER_COUNT }, (_, index) => buildPayload(pattern, index));
  let total = 0;
  const server = createServer((req, res) => {
    const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
    const match = /^\/cover\/(\d+)$/.exec(parsed.pathname);
    const index = match === null ? -1 : Number(match[1]);
    if (index < 0 || index >= COVER_COUNT) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'notFound' }));
      return;
    }
    total += 1;
    const payload = payloads[index];
    res.writeHead(200, {
      'content-type': 'image/jpeg',
      'content-length': payload.byteLength,
      'cache-control': 'no-store',
    });
    res.end(payload);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      const origin = `http://127.0.0.1:${address.port}`;
      resolve({
        origin,
        payloads,
        count: () => total,
        url: (index) => `${origin}/cover/${index}`,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
            server.closeAllConnections?.();
          }),
      });
    });
  });
}

function cacheKeyName(url, size) {
  return createHash('sha256')
    .update(size)
    .update('\0')
    .update(new URL(url).toString())
    .digest('hex');
}

async function inspectCacheDir(dir) {
  let files;
  try {
    files = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && error.code === 'ENOENT') {
      return {
        entries: 0,
        binFiles: 0,
        jsonFiles: 0,
        binBytes: 0,
        metadataBytes: 0,
        bytes: 0,
        tempFiles: 0,
        otherFiles: 0,
        paired: true,
        names: [],
      };
    }
    throw error;
  }
  let binFiles = 0;
  let jsonFiles = 0;
  let binBytes = 0;
  let metadataBytes = 0;
  let tempFiles = 0;
  let otherFiles = 0;
  const binNames = new Set();
  const jsonNames = new Set();
  for (const entry of files) {
    if (!entry.isFile()) continue;
    const size = (await stat(join(dir, entry.name))).size;
    if (entry.name.startsWith('.tmp-')) {
      tempFiles += 1;
      continue;
    }
    const bin = /^([0-9a-f]{64})\.bin$/.exec(entry.name);
    if (bin !== null) {
      binFiles += 1;
      binBytes += size;
      binNames.add(bin[1]);
      continue;
    }
    const meta = /^([0-9a-f]{64})\.json$/.exec(entry.name);
    if (meta !== null) {
      jsonFiles += 1;
      metadataBytes += size;
      jsonNames.add(meta[1]);
      continue;
    }
    otherFiles += 1;
  }
  const paired =
    binNames.size === jsonNames.size && [...binNames].every((name) => jsonNames.has(name));
  return {
    entries: binNames.size,
    binFiles,
    jsonFiles,
    binBytes,
    metadataBytes,
    bytes: binBytes + metadataBytes,
    tempFiles,
    otherFiles,
    paired,
    names: [...binNames],
  };
}

async function fetchCover(baseUrl, url, size = 'l') {
  const target = `${baseUrl}/api/cover?url=${encodeURIComponent(url)}&size=${size}`;
  const startedAt = performance.now();
  const response = await fetch(target);
  const body = Buffer.from(await response.arrayBuffer());
  const elapsedMs = performance.now() - startedAt;
  return {
    status: response.status,
    cacheState: response.headers.get('x-aria-cover-cache'),
    contentType: response.headers.get('content-type'),
    cacheControl: response.headers.get('cache-control'),
    body,
    elapsedMs,
  };
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}

function stripNames(inspection) {
  const { names, ...rest } = inspection;
  void names;
  return rest;
}

function summarize(samples) {
  if (samples.length === 0) {
    return { samples: 0, medianMs: null, minMs: null, maxMs: null };
  }
  const sorted = [...samples].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
  return {
    samples: sorted.length,
    medianMs: round(median),
    minMs: round(sorted[0]),
    maxMs: round(sorted[sorted.length - 1]),
  };
}

function parseCacheLog(logText) {
  const match = /\[cover-cache\] loaded in ([\d.]+) ms \((\d+) entries, ([\d.]+)\/(\d+) MiB\)/.exec(
    logText,
  );
  if (match === null) return null;
  return {
    loadMs: Number(match[1]),
    entries: Number(match[2]),
    bytesMiB: Number(match[3]),
    limitMiB: Number(match[4]),
  };
}

function serverEnv(dataDir, port, maxBytes) {
  return {
    ...process.env,
    MFR_DATA_DIR: dataDir,
    MFR_SERVER_PORT: String(port),
    MFR_COVER_CACHE_MAX_BYTES: String(maxBytes),
    MFR_DEV_COVER_ALLOW_LOOPBACK: '1',
    MFR_DEV_FAKE_LOGIN: '1',
    NODE_ENV: 'test',
  };
}

async function seedLibrary(dataDir, coverUrl) {
  const libraryDir = join(dataDir, 'library');
  await mkdir(libraryDir, { recursive: true });
  const library = {
    version: 1,
    updatedAt: Date.now(),
    playlists: [
      {
        id: 'qq:pl-cover-check',
        provider: 'qq',
        accountId: 'acc-cover-check',
        remoteId: 'pl-cover-check',
        name: 'Cover Cache Check',
        coverUrl,
        trackCount: 1,
        enabled: true,
        lastSyncedAt: Date.now(),
      },
    ],
    tracks: [
      {
        id: 'qq:track-cover-check',
        provider: 'qq',
        remoteId: 'track-cover-check',
        name: 'Offline Cache Track',
        artists: ['Aria'],
        album: 'Cover Cache',
        coverUrl,
        durationMs: 180000,
        playable: true,
        playlistIds: ['qq:pl-cover-check'],
        order: 0,
        playlistOrders: { 'qq:pl-cover-check': 0 },
      },
    ],
  };
  await writeFile(join(libraryDir, 'library.json'), JSON.stringify(library), 'utf8');
}

async function run() {
  const result = {
    ok: false,
    port: SERVER_PORT,
    baselinePort: BASELINE_PORT,
    cacheMaxBytes: COVER_CACHE_MAX_BYTES,
    coverSource: {
      covers: COVER_COUNT,
      bytesPerCover: COVER_BYTES,
      totalBytes: COVER_COUNT * COVER_BYTES,
    },
    warm: null,
    eviction: null,
    timing: null,
    restart: null,
    artifact: 'artifacts/cover-cache.json',
    artifactExists: false,
  };
  let source = null;
  let cacheServer = null;
  let baselineServer = null;
  let cacheDataDir = '';
  let baselineDataDir = '';
  const cacheCoversDir = () => join(cacheDataDir, 'cache', 'covers');

  try {
    if ((await ping(`${SERVER_BASE}/api/health`)) !== null) {
      throw new Error(`port ${SERVER_PORT} is already serving HTTP; free it before running`);
    }
    if ((await ping(`${BASELINE_BASE}/api/health`)) !== null) {
      throw new Error(`port ${BASELINE_PORT} is already serving HTTP; free it before running`);
    }
    source = await startCoverSource();
    cacheDataDir = await mkdtemp(join(tmpdir(), 'mfr-cover-cache-real-'));
    baselineDataDir = await mkdtemp(join(tmpdir(), 'mfr-cover-cache-base-'));
    await seedLibrary(cacheDataDir, source.url(0));
    await seedLibrary(baselineDataDir, source.url(0));

    cacheServer = startServer(serverEnv(cacheDataDir, SERVER_PORT, COVER_CACHE_MAX_BYTES));
    baselineServer = startServer(serverEnv(baselineDataDir, BASELINE_PORT, 0));
    const [cacheReady, baselineReady] = await Promise.all([
      waitForHealth(SERVER_BASE, cacheServer.child),
      waitForHealth(BASELINE_BASE, baselineServer.child),
    ]);
    if (!cacheReady) throw new Error(`cache server did not become healthy on port ${SERVER_PORT}`);
    if (!baselineReady) {
      throw new Error(`baseline server did not become healthy on port ${BASELINE_PORT}`);
    }

    // Warm every distinct cover through the real route. All are first-time misses.
    const warm = {
      requests: COVER_COUNT,
      misses: 0,
      hits: 0,
      bypass: 0,
      upstreamRequests: 0,
      errors: [],
    };
    const upstreamBeforeWarm = source.count();
    for (let index = 0; index < COVER_COUNT; index += 1) {
      const response = await fetchCover(SERVER_BASE, source.url(index));
      if (response.cacheState === 'miss') warm.misses += 1;
      else if (response.cacheState === 'hit') warm.hits += 1;
      else if (response.cacheState === 'bypass') warm.bypass += 1;
      const problem =
        response.status !== 200 ||
        response.cacheState !== 'miss' ||
        response.contentType !== 'image/jpeg' ||
        response.cacheControl !== 'no-store' ||
        !response.body.equals(source.payloads[index]);
      if (problem) {
        warm.errors.push({
          index,
          status: response.status,
          cacheState: response.cacheState,
          contentType: response.contentType,
          cacheControl: response.cacheControl,
          bytes: response.body.byteLength,
        });
      }
    }
    warm.upstreamRequests = source.count() - upstreamBeforeWarm;
    result.warm = warm;

    // Directory must stay inside the 50 MiB cap and the oldest entries must be gone.
    const afterWarm = await inspectCacheDir(cacheCoversDir());
    const recentStart = COVER_COUNT - TIMING_COVER_COUNT;
    const newestNames = new Set(
      Array.from({ length: TIMING_COVER_COUNT }, (_, offset) =>
        cacheKeyName(source.url(recentStart + offset), 'l'),
      ),
    );
    const oldestName = cacheKeyName(source.url(0), 'l');
    const eviction = {
      afterWarm: stripNames(afterWarm),
      evictedOldestAbsent: !afterWarm.names.includes(oldestName),
      recentRetained: [...newestNames].filter((name) => afterWarm.names.includes(name)).length,
      refetch: null,
      postRefetch: null,
    };
    const refetchUpstreamBefore = source.count();
    const refetch = await fetchCover(SERVER_BASE, source.url(0));
    eviction.refetch = {
      status: refetch.status,
      cacheState: refetch.cacheState,
      contentType: refetch.contentType,
      cacheControl: refetch.cacheControl,
      bytesMatch: refetch.body.equals(source.payloads[0]),
      upstreamRequests: source.count() - refetchUpstreamBefore,
    };
    const afterRefetch = await inspectCacheDir(cacheCoversDir());
    eviction.postRefetch = stripNames(afterRefetch);
    result.eviction = eviction;

    // Warm both HTTP clients once so connection setup does not skew the first sample.
    await fetchCover(BASELINE_BASE, source.url(RESTART_COVER_INDEX));
    await fetchCover(SERVER_BASE, source.url(RESTART_COVER_INDEX));
    const timingUpstreamStart = source.count();
    const baseline = { samplesMs: [], errors: [], upstreamRequests: 0, cacheStates: [] };
    const cacheHit = { samplesMs: [], errors: [], upstreamRequests: 0, cacheStates: [] };

    const measure = async (side, baseUrl, index) => {
      const expectedState = side === 'baseline' ? 'bypass' : 'hit';
      const bucket = side === 'baseline' ? baseline : cacheHit;
      const upstreamBefore = source.count();
      try {
        const response = await fetchCover(baseUrl, source.url(index));
        bucket.samplesMs.push(response.elapsedMs);
        bucket.upstreamRequests += source.count() - upstreamBefore;
        bucket.cacheStates.push(response.cacheState);
        const problems = [];
        if (response.status !== 200) problems.push(`status ${response.status}`);
        if (response.cacheState !== expectedState) problems.push(`cache ${response.cacheState}`);
        if (response.contentType !== 'image/jpeg') problems.push(`type ${response.contentType}`);
        if (response.cacheControl !== 'no-store') problems.push(`control ${response.cacheControl}`);
        if (!response.body.equals(source.payloads[index])) problems.push('body mismatch');
        const upstreamDelta = source.count() - upstreamBefore;
        if (side === 'baseline' && upstreamDelta !== 1) {
          problems.push(`upstream ${upstreamDelta}`);
        }
        if (side === 'cacheHit' && upstreamDelta !== 0) {
          problems.push(`upstream ${upstreamDelta}`);
        }
        if (problems.length > 0) {
          bucket.errors.push({ sample: bucket.samplesMs.length - 1, index, problems });
        }
      } catch (error) {
        bucket.errors.push({
          sample: bucket.samplesMs.length,
          index,
          problems: [error instanceof Error ? error.message : String(error)],
        });
      }
    };

    for (let sample = 0; sample < TIMING_SAMPLES; sample += 1) {
      const index = recentStart + (sample % TIMING_COVER_COUNT);
      if (sample % 2 === 0) {
        await measure('baseline', BASELINE_BASE, index);
        await measure('cacheHit', SERVER_BASE, index);
      } else {
        await measure('cacheHit', SERVER_BASE, index);
        await measure('baseline', BASELINE_BASE, index);
      }
    }

    const baselineStats = summarize(baseline.samplesMs);
    const cacheHitStats = summarize(cacheHit.samplesMs);
    result.timing = {
      samplesPerSide: TIMING_SAMPLES,
      covers: TIMING_COVER_COUNT,
      baseline: {
        ...baselineStats,
        errors: baseline.errors.length,
        errorDetails: baseline.errors,
        upstreamRequests: baseline.upstreamRequests,
        cacheStates: [...new Set(baseline.cacheStates)],
      },
      cacheHit: {
        ...cacheHitStats,
        errors: cacheHit.errors.length,
        errorDetails: cacheHit.errors,
        upstreamRequests: cacheHit.upstreamRequests,
        cacheStates: [...new Set(cacheHit.cacheStates)],
      },
      speedup:
        baselineStats.medianMs !== null &&
        cacheHitStats.medianMs !== null &&
        cacheHitStats.medianMs > 0
          ? round(baselineStats.medianMs / cacheHitStats.medianMs)
          : null,
      faster:
        baselineStats.medianMs !== null &&
        cacheHitStats.medianMs !== null &&
        cacheHitStats.medianMs < baselineStats.medianMs,
      upstreamRequestsDuringTiming: source.count() - timingUpstreamStart,
    };

    // Stop the cover source, then restart the service on the same data directory.
    const sourceOrigin = source.origin;
    const sourcePayloads = source.payloads;
    await source.close();
    source = null;
    killTree(baselineServer.child);
    baselineServer = null;
    killTree(cacheServer.child);
    cacheServer = null;
    await Promise.all([waitForDown(BASELINE_BASE), waitForDown(SERVER_BASE)]);

    const beforeRestart = await inspectCacheDir(cacheCoversDir());
    cacheServer = startServer(serverEnv(cacheDataDir, SERVER_PORT, COVER_CACHE_MAX_BYTES));
    if (!(await waitForHealth(SERVER_BASE, cacheServer.child))) {
      throw new Error(`restarted cache server did not become healthy on port ${SERVER_PORT}`);
    }
    const restartLog = parseCacheLog(cacheServer.logs.text);

    const libraryResponse = await fetch(`${SERVER_BASE}/api/library`);
    const libraryText = await libraryResponse.text();
    let libraryBody = null;
    try {
      libraryBody = JSON.parse(libraryText);
    } catch {
      libraryBody = null;
    }

    const offlineCover = await fetchCover(
      SERVER_BASE,
      `${sourceOrigin}/cover/${RESTART_COVER_INDEX}`,
    );
    const offlineMiss = await fetchCover(SERVER_BASE, `${sourceOrigin}/cover/offline-miss`);
    const afterRestart = await inspectCacheDir(cacheCoversDir());

    result.restart = {
      log: restartLog,
      beforeRestart: stripNames(beforeRestart),
      afterRestart: stripNames(afterRestart),
      library: {
        status: libraryResponse.status,
        playlists: Array.isArray(libraryBody?.playlists) ? libraryBody.playlists.length : null,
        tracks: Array.isArray(libraryBody?.tracks) ? libraryBody.tracks.length : null,
        playlistId: libraryBody?.playlists?.[0]?.id ?? null,
        trackId: libraryBody?.tracks?.[0]?.id ?? null,
      },
      cachedCover: {
        index: RESTART_COVER_INDEX,
        status: offlineCover.status,
        cacheState: offlineCover.cacheState,
        contentType: offlineCover.contentType,
        cacheControl: offlineCover.cacheControl,
        bytesMatch: offlineCover.body.equals(sourcePayloads[RESTART_COVER_INDEX]),
      },
      uncachedCoverStatus: offlineMiss.status,
    };

    result.ok =
      warm.misses === COVER_COUNT &&
      warm.hits === 0 &&
      warm.bypass === 0 &&
      warm.upstreamRequests === COVER_COUNT &&
      warm.errors.length === 0 &&
      afterWarm.bytes <= COVER_CACHE_MAX_BYTES &&
      afterWarm.entries > 0 &&
      afterWarm.entries < COVER_COUNT &&
      afterWarm.binFiles === afterWarm.entries &&
      afterWarm.jsonFiles === afterWarm.entries &&
      afterWarm.tempFiles === 0 &&
      afterWarm.otherFiles === 0 &&
      afterWarm.paired &&
      eviction.evictedOldestAbsent &&
      eviction.recentRetained === TIMING_COVER_COUNT &&
      eviction.refetch?.status === 200 &&
      eviction.refetch?.cacheState === 'miss' &&
      eviction.refetch?.bytesMatch === true &&
      eviction.refetch?.upstreamRequests === 1 &&
      eviction.postRefetch?.bytes <= COVER_CACHE_MAX_BYTES &&
      eviction.postRefetch?.paired === true &&
      baselineStats.samples === TIMING_SAMPLES &&
      cacheHitStats.samples === TIMING_SAMPLES &&
      baseline.errors.length === 0 &&
      cacheHit.errors.length === 0 &&
      baseline.upstreamRequests === TIMING_SAMPLES &&
      cacheHit.upstreamRequests === 0 &&
      baseline.cacheStates.every((state) => state === 'bypass') &&
      cacheHit.cacheStates.every((state) => state === 'hit') &&
      result.timing.faster &&
      restartLog !== null &&
      restartLog.entries === afterRestart.entries &&
      afterRestart.entries === beforeRestart.entries &&
      afterRestart.bytes <= COVER_CACHE_MAX_BYTES &&
      afterRestart.paired &&
      result.restart.library.status === 200 &&
      result.restart.library.playlists === 1 &&
      result.restart.library.tracks === 1 &&
      result.restart.library.playlistId === 'qq:pl-cover-check' &&
      result.restart.library.trackId === 'qq:track-cover-check' &&
      result.restart.cachedCover.status === 200 &&
      result.restart.cachedCover.cacheState === 'hit' &&
      result.restart.cachedCover.contentType === 'image/jpeg' &&
      result.restart.cachedCover.cacheControl === 'no-store' &&
      result.restart.cachedCover.bytesMatch === true &&
      result.restart.uncachedCoverStatus === 502;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    if (cacheServer !== null) killTree(cacheServer.child);
    if (baselineServer !== null) killTree(baselineServer.child);
    if (source !== null) await source.close().catch(() => {});
    await Promise.all([waitForDown(BASELINE_BASE), waitForDown(SERVER_BASE)]);
    if (cacheDataDir !== '') {
      await rm(cacheDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    }
    if (baselineDataDir !== '') {
      await rm(baselineDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    }
  }
  return result;
}

const outcome = await run();
try {
  await mkdir(artifactDir, { recursive: true });
  await writeFile(artifactPath, `${JSON.stringify(outcome, null, 2)}\n`, 'utf8');
  outcome.artifactExists = existsSync(artifactPath);
  if (!outcome.artifactExists) {
    outcome.ok = false;
  } else {
    await writeFile(artifactPath, `${JSON.stringify(outcome, null, 2)}\n`, 'utf8');
  }
} catch (error) {
  outcome.ok = false;
  outcome.error ??= error instanceof Error ? error.message : String(error);
}
process.stdout.write(`${JSON.stringify(outcome)}\n`, () => process.exit(outcome.ok ? 0 : 1));
