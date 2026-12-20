#!/usr/bin/env node
// Live S10 verification: boots `npm run dev`, drives a real browser against the
// Vite page, checks the proxied health route, netstat listeners and package.json
// deps, then tears the whole dev process tree down. Prints one JSON line.
import { spawn, spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const PAGE_URL = 'http://127.0.0.1:5173/';
const HEALTH_URL = 'http://127.0.0.1:8787/api/health';
const PORTS = [5173, 8787];
const READY_TIMEOUT_MS = 30_000;
const STATUS_TIMEOUT_MS = 15_000;
const CONNECTED_TEXT = '本地服务已连接';
const FORBIDDEN_DEP_RE =
  /analytics|telemetry|sentry|posthog|mixpanel|amplitude|umami|plausible|matomo|gtag|google-analytics/i;

function killTree(child) {
  if (!child || !child.pid || child.exitCode !== null || child.mfrKilled) return;
  child.mfrKilled = true;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}

async function waitForHttp(url, deadline, child) {
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return null;
    try {
      const res = await fetch(url);
      if (res.ok) return Date.now();
    } catch {
      // Not listening yet.
    }
    await sleep(150);
  }
  return null;
}

// Windows `netstat -ano` rows look like:
//   TCP    127.0.0.1:8787         0.0.0.0:0              LISTENING       12345
function readListeners() {
  const netstat = spawnSync('netstat', ['-ano'], { encoding: 'utf8' });
  if (netstat.status !== 0) return { listeners: [], restrictedOk: false };

  const rows = netstat.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const listeners = [];
  let restrictedOk = true;

  for (const port of PORTS) {
    const local = `127.0.0.1:${port}`;
    const matched = rows.filter((line) => {
      const cols = line.split(/\s+/);
      return cols[0] === 'TCP' && cols[3] === 'LISTENING' && cols[1].endsWith(`:${port}`);
    });
    listeners.push(...matched);
    const onlyLoopback =
      matched.length > 0 && matched.every((line) => line.split(/\s+/)[1] === local);
    restrictedOk = restrictedOk && onlyLoopback;
  }

  return { listeners, restrictedOk };
}

async function readForbiddenDeps() {
  const pkg = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8'));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  return Object.keys(deps).filter((name) => FORBIDDEN_DEP_RE.test(name));
}

async function main() {
  const result = {
    ok: false,
    bootMs: null,
    interactiveMs: null,
    healthOk: false,
    listeners: [],
    forbiddenDeps: [],
  };

  let child;
  let browser;

  try {
    result.forbiddenDeps = await readForbiddenDeps();

    const spawnedAt = Date.now();
    child = spawn('npm run dev', {
      cwd: repoRoot,
      shell: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    process.on('exit', () => killTree(child));

    const deadline = spawnedAt + READY_TIMEOUT_MS;
    const [pageReadyAt, healthReadyAt] = await Promise.all([
      waitForHttp(PAGE_URL, deadline, child),
      waitForHttp(HEALTH_URL, deadline, child),
    ]);
    if (pageReadyAt === null || healthReadyAt === null) return result;
    result.bootMs = pageReadyAt - spawnedAt;

    try {
      browser = await chromium.launch({ channel: 'chrome', headless: true });
    } catch {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
    }

    const page = await browser.newPage();
    await page.goto(PAGE_URL, { waitUntil: 'commit' });

    try {
      await page.waitForFunction(
        (expected) => {
          const el = document.querySelector('#server-status');
          if (el === null || el.textContent?.trim() !== expected) return false;
          globalThis.__mfrConnectedAt = performance.now();
          return true;
        },
        CONNECTED_TEXT,
        { timeout: STATUS_TIMEOUT_MS, polling: 50 },
      );
      result.interactiveMs = Math.round(await page.evaluate(() => globalThis.__mfrConnectedAt));
    } catch {
      result.interactiveMs = null;
    }

    const health = await page.evaluate(async () => {
      const res = await fetch('/api/health');
      return {
        status: res.status,
        contentType: res.headers.get('content-type') ?? '',
        body: await res.text(),
      };
    });
    let body = null;
    try {
      body = JSON.parse(health.body);
    } catch {
      body = null;
    }
    result.healthOk =
      health.status === 200 &&
      health.contentType.toLowerCase().includes('application/json') &&
      body?.status === 'ok' &&
      body?.service === 'musicflxrid';

    const { listeners, restrictedOk } = readListeners();
    result.listeners = listeners;

    result.ok =
      result.bootMs !== null &&
      result.interactiveMs !== null &&
      result.healthOk &&
      restrictedOk &&
      result.forbiddenDeps.length === 0;
  } catch {
    result.ok = false;
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch {
        // Already closed.
      }
    }
    killTree(child);
  }

  return result;
}

const result = await main();
process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1));
