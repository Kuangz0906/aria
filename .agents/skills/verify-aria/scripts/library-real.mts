import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { openVault, resolveVaultDir } from '../../../../server/src/auth/vault.ts';
import { parseCredential } from '../../../../server/src/providers/types.ts';

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const SERVER_PORT = 8796;
const BASE = `http://127.0.0.1:${SERVER_PORT}`;
const START_TIMEOUT_MS = 30_000;
const JOB_TIMEOUT_MS = 180_000;
const LIMIT_MS = 30_000;
const CREDENTIAL_PATH = join(repoRoot, 'data', 'm0', 'qq-credential.json');

function killTree(child: ReturnType<typeof spawn> | null): void {
  if (child === null || child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  if (child.exitCode === null) child.kill();
}

async function waitForHttp(url: string, deadlineMs: number): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  let lastError = 'no attempt';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = `status ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`timed out waiting for ${url}: ${lastError}`);
}

async function readJson(response: Response): Promise<any> {
  return response.json();
}

async function listFiles(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true, recursive: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath ?? dir, entry.name).slice(dir.length))
      .sort();
  } catch {
    return [];
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickNumber(value: unknown, field: string): number {
  if (!isRecord(value)) throw new Error(`expected object for ${field}`);
  const raw = value[field];
  if (typeof raw !== 'number') throw new Error(`expected number field ${field}`);
  return raw;
}

async function main(): Promise<void> {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-library-real-'));
  const repoDataDir = join(repoRoot, 'data');
  const repoDataBefore = await listFiles(repoDataDir);
  const result: Record<string, unknown> = {
    ok: false,
    port: SERVER_PORT,
    playlist: null,
    job: null,
    importedTracks: null,
    libraryTracks: null,
    playlistTrackCount: null,
    unplayableTracks: null,
    duplicatesDeduped: null,
    elapsedMs: null,
    limitMs: LIMIT_MS,
    vaultPersisted: false,
    repoDataUnchanged: false,
  };
  let server: ReturnType<typeof spawn> | null = null;
  try {
    const rawCredential = await readFile(CREDENTIAL_PATH, 'utf8');
    const parsed: unknown = JSON.parse(rawCredential);
    if (!isRecord(parsed) || typeof parsed.musicid !== 'number') {
      throw new Error('M0 credential file has no numeric musicid');
    }
    const credential = parseCredential(rawCredential);
    const vault = await openVault({ dir: resolveVaultDir(dataDir) });
    await vault.save({
      account: {
        id: `qq:${parsed.musicid}`,
        provider: 'qq',
        nickname: 'M0 实机账号',
        avatarUrl: '',
        vip: false,
        status: 'ok',
        boundAt: Date.now(),
      },
      credential,
    });
    result.vaultPersisted = existsSync(join(dataDir, 'vault', 'vault.bin'));

    server = spawn('npx', ['tsx', 'server/src/index.ts'], {
      cwd: repoRoot,
      shell: true,
      windowsHide: true,
      stdio: 'ignore',
      env: { ...process.env, MFR_DATA_DIR: dataDir, MFR_SERVER_PORT: String(SERVER_PORT) },
    });
    await waitForHttp(`${BASE}/api/health`, START_TIMEOUT_MS);

    const playlistsResponse = await fetch(`${BASE}/api/playlists`);
    const playlistsBody = await readJson(playlistsResponse);
    if (playlistsResponse.status !== 200 || !Array.isArray(playlistsBody.playlists)) {
      throw new Error(`GET /api/playlists failed: ${playlistsResponse.status} ${JSON.stringify(playlistsBody)}`);
    }
    const candidates = playlistsBody.playlists.filter(
      (playlist: unknown): playlist is { id: string; name: string; trackCount: number } =>
        isRecord(playlist) && typeof playlist.id === 'string' && typeof playlist.trackCount === 'number' && playlist.trackCount > 0,
    );
    if (candidates.length === 0) {
      throw new Error('real account has no non-empty playlist');
    }
    candidates.sort((left, right) => left.trackCount - right.trackCount);
    const chosen = process.env.MFR_LIBRARY_REAL_PICK === 'largest' ? candidates[candidates.length - 1] : candidates[0];
    result.playlist = { id: chosen.id, name: chosen.name, trackCount: chosen.trackCount };

    const startedAt = Date.now();
    const importResponse = await fetch(`${BASE}/api/library/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ playlistIds: [chosen.id] }),
    });
    const importBody = await readJson(importResponse);
    if (importResponse.status !== 202 || typeof importBody.jobId !== 'string') {
      throw new Error(`POST /api/library/import failed: ${importResponse.status} ${JSON.stringify(importBody)}`);
    }
    const deadline = Date.now() + JOB_TIMEOUT_MS;
    let job: unknown = null;
    while (Date.now() < deadline) {
      const response = await fetch(`${BASE}/api/library/import/${encodeURIComponent(importBody.jobId)}`);
      job = await readJson(response);
      if (isRecord(job) && job.status !== 'running') break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const elapsedMs = Date.now() - startedAt;
    result.elapsedMs = elapsedMs;
    result.job = job;

    const libraryResponse = await fetch(`${BASE}/api/library`);
    const libraryBody = await readJson(libraryResponse);
    const tracks = Array.isArray(libraryBody.tracks) ? libraryBody.tracks : [];
    const importedTracks = pickNumber(job, 'importedTracks');
    const unplayableTracks = tracks.filter((track: unknown) => isRecord(track) && track.playable === false).length;
    const duplicatesDeduped = importedTracks - tracks.length;
    result.importedTracks = importedTracks;
    result.libraryTracks = tracks.length;
    result.playlistTrackCount = chosen.trackCount;
    result.unplayableTracks = unplayableTracks;
    result.duplicatesDeduped = duplicatesDeduped;

    const repoDataAfter = await listFiles(repoDataDir);
    result.repoDataUnchanged = JSON.stringify(repoDataBefore) === JSON.stringify(repoDataAfter);

    const jobOk =
      isRecord(job) &&
      job.status === 'done' &&
      Array.isArray(job.errors) &&
      job.errors.length === 0 &&
      job.donePlaylists === 1 &&
      job.totalPlaylists === 1;
    result.ok =
      jobOk &&
      importedTracks === chosen.trackCount &&
      tracks.length === importedTracks - duplicatesDeduped &&
      duplicatesDeduped >= 0 &&
      elapsedMs <= LIMIT_MS &&
      result.vaultPersisted === true &&
      result.repoDataUnchanged === true;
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
