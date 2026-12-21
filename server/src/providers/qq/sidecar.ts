import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createHttpTransport } from './transport.ts';
import type { QqTransport, SidecarRequest, SidecarResponse } from './types.ts';
import { isRecord } from './types.ts';

export interface QqSidecarHandle {
  baseUrl: string;
  token: string;
  transport: QqTransport;
  close(): Promise<void>;
}

export interface SpawnQqSidecarOptions {
  timeoutMs?: number;
}

const DEFAULT_START_TIMEOUT_MS = 30_000;
const CLOSE_TIMEOUT_MS = 3_000;
const STDERR_TAIL_LIMIT = 2_000;
const SIDECAR_HOST = '127.0.0.1';

function readListeningPort(line: string): number | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed['event'] !== 'listening') {
    return null;
  }
  const port = parsed['port'];
  if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65_535) {
    return null;
  }
  return port;
}

function terminateChild(child: ChildProcessWithoutNullStreams, pid: number): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  child.kill();
}

function closeChild(child: ChildProcessWithoutNullStreams): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = (): void => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, CLOSE_TIMEOUT_MS);
    child.once('exit', finish);
    child.stdin.end();
    if (child.exitCode !== null || child.signalCode !== null) {
      finish();
      return;
    }
    if (child.pid !== undefined) {
      terminateChild(child, child.pid);
    }
  });
}

export function spawnQqSidecar(options: SpawnQqSidecarOptions = {}): Promise<QqSidecarHandle> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_START_TIMEOUT_MS;
  const token = randomBytes(16).toString('hex');
  const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
  const venvPython =
    process.platform === 'win32'
      ? join(repoRoot, 'qq-bridge', '.venv', 'Scripts', 'python.exe')
      : join(repoRoot, 'qq-bridge', '.venv', 'bin', 'python');
  const scriptArgs = [
    'qq-bridge/src/mfr_qq_sidecar.py',
    '--port',
    '0',
    '--token',
    token,
    '--watch-stdin',
  ];
  const child = spawn(
    existsSync(venvPython) ? venvPython : 'uv',
    existsSync(venvPython) ? scriptArgs : ['run', '--project', 'qq-bridge', 'python', ...scriptArgs],
    {
      cwd: repoRoot,
      shell: true,
      windowsHide: true,
      stdio: 'pipe',
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
    },
  );

  return new Promise<QqSidecarHandle>((resolve, reject) => {
    let settled = false;
    let exited = false;
    let stderrTail = '';
    const lines = createInterface({ input: child.stdout });

    const tailSuffix = (): string => (stderrTail.trim().length > 0 ? `；stderr: ${stderrTail.trim()}` : '');

    const cleanup = (): void => {
      clearTimeout(timer);
      lines.close();
      child.stdout.resume();
      child.stderr.resume();
    };

    const fail = (message: string): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if (!exited && child.pid !== undefined) {
        terminateChild(child, child.pid);
      }
      reject(new Error(message));
    };

    const timer = setTimeout(() => {
      fail(`QQ 侧车启动超时（${timeoutMs}ms）${tailSuffix()}`);
    }, timeoutMs);

    child.stdin.on('error', () => undefined);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderrTail = `${stderrTail}${chunk}`.slice(-STDERR_TAIL_LIMIT);
    });
    child.on('error', (error: Error) => {
      fail(`无法启动 QQ 侧车：${error.message}`);
    });
    child.on('exit', (code, signal) => {
      exited = true;
      fail(`QQ 侧车提前退出（code=${code ?? 'null'}，signal=${signal ?? 'null'}）${tailSuffix()}`);
    });
    lines.on('line', (line: string) => {
      if (settled) {
        return;
      }
      const port = readListeningPort(line);
      if (port === null) {
        return;
      }
      settled = true;
      cleanup();
      const baseUrl = `http://${SIDECAR_HOST}:${port}`;
      resolve({
        baseUrl,
        token,
        transport: createHttpTransport({ baseUrl, token }),
        close: () => closeChild(child),
      });
    });
  });
}

export function createLazySidecarTransport(): QqTransport {
  let pending: Promise<QqSidecarHandle> | null = null;

  function ensureStarted(): Promise<QqSidecarHandle> {
    if (pending === null) {
      pending = spawnQqSidecar().catch((error: unknown) => {
        pending = null;
        if (error instanceof Error) {
          throw error;
        }
        throw new Error(String(error));
      });
    }
    return pending;
  }

  return {
    async request(request: SidecarRequest): Promise<SidecarResponse> {
      const handle = await ensureStarted();
      return handle.transport.request(request);
    },
  };
}

let sharedSidecarTransport: QqTransport | null = null;

export function getSharedSidecarTransport(): QqTransport {
  if (sharedSidecarTransport === null) {
    sharedSidecarTransport = createLazySidecarTransport();
  }
  return sharedSidecarTransport;
}

export async function warmQqSidecar(): Promise<void> {
  await getSharedSidecarTransport().request({ method: 'GET', path: '/health' });
}
