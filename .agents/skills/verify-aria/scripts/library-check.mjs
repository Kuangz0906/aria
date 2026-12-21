import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const SERVER_PORT = 8799;
const BASE = `http://127.0.0.1:${SERVER_PORT}`;
const START_TIMEOUT_MS = 30000;
const JOB_TIMEOUT_MS = 10000;

function killTree(child) {
  if (child === null || child.pid === undefined) {
    return;
  }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  if (child.exitCode !== null) {
    return;
  }
  child.kill();
}

async function waitForHttp(url, deadlineMs) {
  const deadline = Date.now() + deadlineMs;
  let lastError = 'no attempt';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return response;
      }
      lastError = `status ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`timed out waiting for ${url}: ${lastError}`);
}

function listenersOn(port) {
  const result = spawnSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) {
    return [];
  }
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.includes('LISTENING') && line.includes(`:${port} `))
    .map((line) => line.split(/\s+/)[1]);
}

async function readJson(response) {
  return response.json();
}

async function startImport(playlistIds) {
  const response = await fetch(`${BASE}/api/library/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ playlistIds }),
  });
  return { status: response.status, body: await readJson(response) };
}

async function waitForJob(jobId) {
  const deadline = Date.now() + JOB_TIMEOUT_MS;
  let job = null;
  while (Date.now() < deadline) {
    const response = await fetch(`${BASE}/api/library/import/${encodeURIComponent(jobId)}`);
    job = await readJson(response);
    if (job !== null && typeof job === 'object' && job.status !== 'running') {
      return job;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`import job ${jobId} did not finish: ${JSON.stringify(job)}`);
}

async function readLibrary() {
  const response = await fetch(`${BASE}/api/library`);
  return { status: response.status, body: await readJson(response) };
}

async function main() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-library-check-'));
  const result = {
    ok: false,
    port: SERVER_PORT,
    playlists: null,
    commuteJob: null,
    bothJob: null,
    libraryAfterCommute: null,
    libraryAfterBoth: null,
    removedTracks: null,
    libraryFile: null,
    logHasTiming: false,
    logLeaksCredential: false,
    libraryLeaksCredential: false,
    portReleased: false,
  };
  let server = null;
  let logs = '';
  try {
    server = spawn('npx', ['tsx', 'server/src/index.ts'], {
      cwd: repoRoot,
      shell: true,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        MFR_DATA_DIR: dataDir,
        MFR_SERVER_PORT: String(SERVER_PORT),
        MFR_DEV_FAKE_LOGIN: '1',
      },
    });
    server.stdout.setEncoding('utf8');
    server.stderr.setEncoding('utf8');
    server.stdout.on('data', (chunk) => {
      logs += chunk;
    });
    server.stderr.on('data', (chunk) => {
      logs += chunk;
    });
    await waitForHttp(`${BASE}/api/health`, START_TIMEOUT_MS);

    const loginResponse = await fetch(`${BASE}/api/dev/fake-login`, { method: 'POST' });
    if (loginResponse.status !== 200) {
      throw new Error(`fake login failed with ${loginResponse.status}`);
    }

    const playlistsResponse = await fetch(`${BASE}/api/playlists`);
    const playlistsBody = await readJson(playlistsResponse);
    const playlists = Array.isArray(playlistsBody.playlists) ? playlistsBody.playlists : [];
    result.playlists = playlists.map((playlist) => ({ id: playlist.id, name: playlist.name, trackCount: playlist.trackCount }));

    const first = await startImport(['qq:pl-commute']);
    if (first.status !== 202 || typeof first.body.jobId !== 'string') {
      throw new Error(`first import did not start: ${first.status} ${JSON.stringify(first.body)}`);
    }
    result.commuteJob = await waitForJob(first.body.jobId);
    const afterCommute = await readLibrary();
    const commuteTracks = Array.isArray(afterCommute.body.tracks) ? afterCommute.body.tracks : [];
    result.libraryAfterCommute = {
      status: afterCommute.status,
      playlists: Array.isArray(afterCommute.body.playlists) ? afterCommute.body.playlists.length : null,
      tracks: commuteTracks.length,
      unplayableFlagged: commuteTracks.some((track) => track.playable === false),
      hasOrders:
        commuteTracks.length > 0 &&
        commuteTracks.every(
          (track) => Array.isArray(track.playlistIds) && track.playlistOrders !== null && typeof track.playlistOrders === 'object',
        ),
    };

    const second = await startImport(['qq:pl-commute', 'qq:pl-focus']);
    if (second.status !== 202 || typeof second.body.jobId !== 'string') {
      throw new Error(`second import did not start: ${second.status} ${JSON.stringify(second.body)}`);
    }
    result.bothJob = await waitForJob(second.body.jobId);
    const afterBoth = await readLibrary();
    result.libraryAfterBoth = {
      status: afterBoth.status,
      playlists: Array.isArray(afterBoth.body.playlists) ? afterBoth.body.playlists.length : null,
      tracks: Array.isArray(afterBoth.body.tracks) ? afterBoth.body.tracks.length : null,
    };

    const removeResponse = await fetch(`${BASE}/api/library/playlists/${encodeURIComponent('qq:pl-commute')}`, {
      method: 'DELETE',
    });
    const removeBody = await readJson(removeResponse);
    result.removedTracks = Array.isArray(removeBody.removedTracks) ? removeBody.removedTracks.length : null;
    const remaining = Array.isArray(removeBody.library?.tracks) ? removeBody.library.tracks.length : null;

    const libraryDir = join(dataDir, 'library');
    const libraryPath = join(libraryDir, 'library.json');
    const files = existsSync(libraryDir) ? await readdir(libraryDir) : [];
    const raw = existsSync(libraryPath) ? await readFile(libraryPath, 'utf8') : '';
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    result.libraryFile = {
      exists: existsSync(libraryPath),
      files,
      version: parsed?.version ?? null,
      playlists: Array.isArray(parsed?.playlists) ? parsed.playlists.length : null,
      tracks: Array.isArray(parsed?.tracks) ? parsed.tracks.length : null,
      tracksAfterRemove: remaining,
    };
    result.libraryLeaksCredential = raw.includes('fake-cred');

    killTree(server);
    server = null;
    result.portReleased = listenersOn(SERVER_PORT).length === 0;
    result.logHasTiming = /\[library\] playlist qq:pl-commute \d+ tracks in \d+ ms/.test(logs);
    result.logLeaksCredential = logs.includes('fake-cred');

    result.ok =
      playlists.length === 2 &&
      result.commuteJob?.status === 'done' &&
      result.commuteJob?.importedTracks === 3 &&
      result.commuteJob?.donePlaylists === 1 &&
      result.commuteJob?.totalPlaylists === 1 &&
      Array.isArray(result.commuteJob?.errors) &&
      result.commuteJob.errors.length === 0 &&
      result.libraryAfterCommute?.status === 200 &&
      result.libraryAfterCommute?.playlists === 1 &&
      result.libraryAfterCommute?.tracks === 3 &&
      result.libraryAfterCommute?.unplayableFlagged === true &&
      result.libraryAfterCommute?.hasOrders === true &&
      result.bothJob?.status === 'done' &&
      result.bothJob?.importedTracks === 5 &&
      result.libraryAfterBoth?.playlists === 2 &&
      result.libraryAfterBoth?.tracks === 5 &&
      result.removedTracks === 3 &&
      result.libraryFile?.exists === true &&
      result.libraryFile?.files?.length === 1 &&
      result.libraryFile?.version === 1 &&
      result.libraryFile?.playlists === 1 &&
      result.libraryFile?.tracks === 2 &&
      result.libraryFile?.tracksAfterRemove === 2 &&
      result.libraryLeaksCredential === false &&
      result.logLeaksCredential === false &&
      result.logHasTiming === true &&
      result.portReleased === true;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    killTree(server);
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
  process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1));
}

await main();
