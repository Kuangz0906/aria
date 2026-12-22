import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { URL, fileURLToPath } from 'node:url';

export const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const webPort = Number(process.env.MFR_WEB_PORT ?? 5173);
const serverPort = Number(process.env.MFR_SERVER_PORT ?? 8787);
export const WEB_URL = `http://127.0.0.1:${webPort}/`;
export const HEALTH_URL = `http://127.0.0.1:${serverPort}/api/health`;
export const READY_TIMEOUT_MS = 30_000;

const killed = new WeakSet();

export function killTree(child) {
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

function ping(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      const ok = (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300;
      res.resume();
      res.on('end', () => resolve(ok));
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

export async function waitForHttp(url, { deadline = Date.now() + READY_TIMEOUT_MS, child } = {}) {
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) return null;
    if (await ping(url)) return Date.now();
    await sleep(150);
  }
  return null;
}

export function startDev(options = {}) {
  const env = { ...process.env, ...(options.env ?? {}) };
  const child = spawn('npm run dev', {
    cwd: repoRoot,
    shell: true,
    stdio: options.stdio ?? 'ignore',
    windowsHide: true,
    env,
  });
  const onExit = () => killTree(child);
  process.on('exit', onExit);
  return {
    child,
    stop() {
      process.off('exit', onExit);
      killTree(child);
    },
  };
}
