import { cp, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const usageError = 'usage: npm run data:pull -- --from <checkout path>';

function parseFrom(args: string[]): string | null {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--from') {
      const value = args[index + 1];
      if (value === undefined || value.length === 0 || value.startsWith('--')) return null;
      return value;
    }
    if (arg.startsWith('--from=')) {
      const value = arg.slice('--from='.length);
      if (value.length === 0) return null;
      return value;
    }
  }
  return null;
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}

interface DirTotals {
  files: number;
  bytes: number;
}

async function measure(dir: string): Promise<DirTotals> {
  const totals: DirTotals = { files: 0, bytes: 0 };
  const pending = [dir];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        pending.push(fullPath);
        continue;
      }
      if (entry.isFile()) {
        totals.files += 1;
        totals.bytes += (await stat(fullPath)).size;
      }
    }
  }
  return totals;
}

function samePath(left: string, right: string): boolean {
  if (process.platform === 'win32') return left.toLowerCase() === right.toLowerCase();
  return left === right;
}

function writeError(message: string): void {
  process.stderr.write(`${JSON.stringify({ ok: false, error: message })}\n`);
  process.exitCode = 1;
}

async function main(): Promise<void> {
  const fromArg = parseFrom(process.argv.slice(2));
  if (fromArg === null) {
    writeError(usageError);
    return;
  }
  const source = resolve(fromArg, 'data');
  const target = join(repoRoot, 'data');
  if (!(await isDirectory(source))) {
    writeError(`source is not a directory: ${source}`);
    return;
  }
  const realSource = await realpath(source);
  const realRepo = await realpath(repoRoot);
  const realTarget = join(realRepo, 'data');
  if (samePath(realSource, realTarget) || samePath(realSource, realRepo)) {
    writeError(`refusing to copy data onto itself: ${source}`);
    return;
  }
  const totals = await measure(source);
  const staging = join(repoRoot, '.data-pull-staging');
  await rm(staging, { recursive: true, force: true });
  try {
    await cp(source, staging, { recursive: true, force: true });
    await rm(target, { recursive: true, force: true });
    await rename(staging, target);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
  const result = {
    ok: true,
    from: source,
    to: target,
    files: totals.files,
    bytes: totals.bytes,
  };
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  writeError(message);
});
