import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const SERVER_PORT = 8798;
const START_TIMEOUT_MS = 30000;

function killTree(child) {
  if (child === null || child.exitCode !== null || child.pid === undefined) {
    return;
  }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  child.kill();
}

function waitForListening(child, token) {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout });
    const timer = setTimeout(() => {
      lines.close();
      reject(new Error(`sidecar did not report a port within ${START_TIMEOUT_MS} ms`));
    }, START_TIMEOUT_MS);
    lines.on('line', (line) => {
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        return;
      }
      if (parsed !== null && typeof parsed === 'object' && parsed.event === 'listening' && typeof parsed.port === 'number') {
        clearTimeout(timer);
        lines.close();
        resolve(parsed.port);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      lines.close();
      reject(new Error(`sidecar exited before listening (code=${code}, tokenLength=${token.length})`));
    });
  });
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

async function main() {
  const token = randomBytes(16).toString('hex');
  const tempDir = await mkdtemp(join(tmpdir(), 'mfr-qq-check-'));
  let sidecar = null;
  let server = null;
  try {
    sidecar = spawn(
      'uv',
      ['run', '--project', 'qq-bridge', 'python', 'qq-bridge/src/mfr_qq_sidecar.py', '--port', '0', '--token', token, '--watch-stdin'],
      { cwd: repoRoot, shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const sidecarPort = await waitForListening(sidecar, token);
    const sidecarBase = `http://127.0.0.1:${sidecarPort}`;
    const unauth = await fetch(`${sidecarBase}/health`);
    const authed = await fetch(`${sidecarBase}/health`, { headers: { 'X-MFR-Token': token } });
    const healthBody = await authed.json();
    const sidecarListeners = listenersOn(sidecarPort);
    const loopbackOnly = sidecarListeners.length > 0 && sidecarListeners.every((addr) => addr.startsWith('127.0.0.1:'));
    killTree(sidecar);
    sidecar = null;

    server = spawn('npx', ['tsx', 'server/src/index.ts'], {
      cwd: repoRoot,
      shell: true,
      windowsHide: true,
      stdio: 'ignore',
      env: { ...process.env, MFR_DATA_DIR: tempDir, MFR_SERVER_PORT: String(SERVER_PORT) },
    });
    await waitForHttp(`http://127.0.0.1:${SERVER_PORT}/api/health`, START_TIMEOUT_MS);
    const providersResponse = await fetch(`http://127.0.0.1:${SERVER_PORT}/api/providers`);
    const providersBody = await providersResponse.json();
    const providers = Array.isArray(providersBody.providers) ? providersBody.providers : [];
    const accountsResponse = await fetch(`http://127.0.0.1:${SERVER_PORT}/api/accounts`);
    killTree(server);
    server = null;

    const ok =
      unauth.status === 401 &&
      authed.status === 200 &&
      healthBody.status === 'ok' &&
      loopbackOnly &&
      providersResponse.status === 200 &&
      providers.includes('fake') &&
      providers.includes('qq') &&
      accountsResponse.status === 200;
    process.stdout.write(
      `${JSON.stringify({
        ok,
        sidecar: {
          port: sidecarPort,
          unauthStatus: unauth.status,
          healthStatus: authed.status,
          healthBody,
          loopbackOnly,
        },
        server: {
          port: SERVER_PORT,
          providersStatus: providersResponse.status,
          providers,
          accountsStatus: accountsResponse.status,
        },
      })}\n`,
    );
    process.exitCode = ok ? 0 : 1;
  } finally {
    killTree(sidecar);
    killTree(server);
    await rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) })}\n`);
  process.exitCode = 1;
});
