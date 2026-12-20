import { spawn } from 'node:child_process';
import { clearTimeout, setTimeout } from 'node:timers';
import process from 'node:process';
import { repoRoot } from './lib/run-dev.mjs';

const BUILD_TIMEOUT_MS = 120_000;

function runBuild() {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn('npx vite build', {
      cwd: repoRoot,
      shell: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve({ buildMs: null, exitCode: null, timedOut: true });
    }, BUILD_TIMEOUT_MS);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ buildMs: Date.now() - startedAt, exitCode: code, timedOut: false });
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ buildMs: null, exitCode: null, timedOut: false });
    });
  });
}

const result = await runBuild();
const ok = !result.timedOut && result.exitCode === 0 && result.buildMs !== null;
process.stdout.write(`${JSON.stringify({ ok, ...result })}\n`, () => process.exit(ok ? 0 : 1));
