import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const PORT = 8797;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const HEALTH_URL = `${BASE_URL}/api/health`;
const ACCOUNTS_URL = `${BASE_URL}/api/accounts`;
const FAKE_LOGIN_URL = `${BASE_URL}/api/dev/fake-login`;
const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const READY_TIMEOUT_MS = 30_000;

const killed = new WeakSet();

function killTree(child) {
  if (!child?.pid || child.exitCode !== null || killed.has(child)) return;
  killed.add(child);
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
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
    const text = await res.text();
    return { status: res.status, text };
  } catch {
    return null;
  }
}

async function waitForHealth(child) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return false;
    const res = await ping(HEALTH_URL);
    if (res !== null && res.status === 200) return true;
    await sleep(150);
  }
  return false;
}

async function waitForDown() {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if ((await ping(HEALTH_URL)) === null) return true;
    await sleep(100);
  }
  return false;
}

function parseLoadMs(logText) {
  const match = /\[vault\] loaded in ([\d.]+) ms \(\d+ accounts\)/.exec(logText);
  if (match === null) return null;
  return Number(match[1]);
}

async function requestJson(url, options) {
  const res = await fetch(url, options);
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: res.status, body, text };
}

function isBinary(buffer) {
  try {
    JSON.parse(buffer.toString('utf8'));
    return false;
  } catch {
    return true;
  }
}

function containsAny(buffer, needles) {
  return needles.some((needle) => buffer.includes(Buffer.from(needle, 'utf8')));
}

async function run() {
  const result = {
    ok: false,
    port: PORT,
    firstLoadMs: null,
    secondLoadMs: null,
    accountId: null,
    accountsAfterRestart: [],
    vaultFiles: [],
    ciphertextLeaksPlaintext: true,
    logLeaksPlaintext: true,
    devRouteDisabledAfterRestart: false,
  };
  let child = null;
  let tempDir = '';

  try {
    tempDir = await mkdtemp(`${tmpdir()}${sep}mfr-vault-check-`);
    const first = startServer({
      ...process.env,
      MFR_DATA_DIR: tempDir,
      MFR_DEV_FAKE_LOGIN: '1',
      MFR_SERVER_PORT: String(PORT),
    });
    child = first.child;
    if (!(await waitForHealth(child))) {
      throw new Error(`first server did not become healthy on port ${PORT}`);
    }
    result.firstLoadMs = parseLoadMs(first.logs.text);
    if (result.firstLoadMs === null) {
      throw new Error('first startup did not log [vault] loaded in <N> ms');
    }

    const login = await requestJson(FAKE_LOGIN_URL, { method: 'POST' });
    if (login.status !== 200) {
      throw new Error(`POST /api/dev/fake-login returned HTTP ${login.status}`);
    }
    const account = login.body && typeof login.body === 'object' ? login.body.account : null;
    if (
      account === null ||
      typeof account !== 'object' ||
      typeof account.id !== 'string' ||
      typeof account.nickname !== 'string' ||
      account.nickname.length === 0
    ) {
      throw new Error('fake login response had no account id and nickname');
    }
    result.accountId = account.id;
    const accountId = account.id;
    const nickname = account.nickname;

    const firstAccounts = await requestJson(ACCOUNTS_URL);
    if (firstAccounts.status !== 200) {
      throw new Error(`first GET /api/accounts returned HTTP ${firstAccounts.status}`);
    }
    const firstList = Array.isArray(firstAccounts.body?.accounts) ? firstAccounts.body.accounts : [];
    if (!firstList.some((item) => item !== null && typeof item === 'object' && item.id === accountId)) {
      throw new Error('first GET /api/accounts did not include the fake-login account');
    }
    if (firstAccounts.text.includes('fake-cred')) {
      throw new Error('GET /api/accounts response leaked credential text');
    }

    killTree(child);
    child = null;
    if (!(await waitForDown())) {
      throw new Error(`port ${PORT} stayed open after stopping the first server`);
    }

    const vaultDir = join(tempDir, 'vault');
    const bin = await readFile(join(vaultDir, 'vault.bin'));
    const key = await readFile(join(vaultDir, 'vault.key'));
    result.vaultFiles = [
      { name: 'vault.bin', bytes: bin.length, binary: isBinary(bin) },
      { name: 'vault.key', bytes: key.length, binary: isBinary(key) },
    ];
    if (bin.length < 34 || bin.subarray(0, 4).toString('ascii') !== 'MFRV') {
      throw new Error('vault.bin is missing the MFRV envelope');
    }
    if (key.length !== 32) {
      throw new Error(`vault.key is ${key.length} bytes instead of 32`);
    }
    if (!result.vaultFiles.every((file) => file.binary)) {
      throw new Error('vault files are not binary data');
    }
    const needles = ['fake-cred', 'fake-qr-1', nickname];
    result.ciphertextLeaksPlaintext = containsAny(bin, needles) || containsAny(key, needles);
    if (result.ciphertextLeaksPlaintext) {
      throw new Error('vault files contain plaintext credential, QR key, or nickname');
    }

    const env2 = { ...process.env, MFR_DATA_DIR: tempDir, MFR_SERVER_PORT: String(PORT) };
    delete env2.MFR_DEV_FAKE_LOGIN;
    const second = startServer(env2);
    child = second.child;
    if (!(await waitForHealth(child))) {
      throw new Error(`second server did not become healthy on port ${PORT}`);
    }
    result.secondLoadMs = parseLoadMs(second.logs.text);
    if (result.secondLoadMs === null) {
      throw new Error('second startup did not log [vault] loaded in <N> ms');
    }

    const secondAccounts = await requestJson(ACCOUNTS_URL);
    if (secondAccounts.status !== 200) {
      throw new Error(`second GET /api/accounts returned HTTP ${secondAccounts.status}`);
    }
    const secondList = Array.isArray(secondAccounts.body?.accounts) ? secondAccounts.body.accounts : [];
    result.accountsAfterRestart = secondList
      .filter((item) => item !== null && typeof item === 'object' && typeof item.id === 'string')
      .map((item) => item.id);
    const survived = secondList.some(
      (item) =>
        item !== null &&
        typeof item === 'object' &&
        item.id === accountId &&
        item.nickname === nickname,
    );
    if (!survived) {
      throw new Error('account did not survive the restart');
    }

    const disabled = await requestJson(FAKE_LOGIN_URL, { method: 'POST' });
    result.devRouteDisabledAfterRestart = disabled.status === 404;
    if (!result.devRouteDisabledAfterRestart) {
      throw new Error(`POST /api/dev/fake-login returned HTTP ${disabled.status} after restart`);
    }

    result.logLeaksPlaintext = containsAny(Buffer.from(`${first.logs.text}\n${second.logs.text}`, 'utf8'), needles);
    if (result.logLeaksPlaintext) {
      throw new Error('captured server logs contain plaintext credential, QR key, or nickname');
    }

    result.ok = true;
    return result;
  } finally {
    if (child !== null) killTree(child);
    if (tempDir !== '') {
      await waitForDown();
      await rm(tempDir, { recursive: true, force: true });
    }
  }
}

try {
  const result = await run();
  process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1));
} catch (error) {
  const failure = { ok: false, error: error instanceof Error ? error.message : String(error) };
  process.stdout.write(`${JSON.stringify(failure)}\n`, () => process.exit(1));
}
