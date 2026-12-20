import { spawnSync } from 'node:child_process';
import process from 'node:process';

const WEB_PORT = 5173;
const SERVER_PORT = 8787;
const HEALTH_URL = `http://127.0.0.1:${SERVER_PORT}/api/health`;

function readNetstatRows() {
  const netstat = spawnSync('netstat', ['-ano'], { encoding: 'utf8' });
  if (netstat.status !== 0 || typeof netstat.stdout !== 'string') return [];
  return netstat.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function listeningAddresses(rows, port) {
  const suffix = `:${port}`;
  return rows
    .map((line) => line.split(/\s+/))
    .filter((cols) => cols[0] === 'TCP' && cols[3] === 'LISTENING' && cols[1].endsWith(suffix))
    .map((cols) => cols[1]);
}

async function readHealth() {
  try {
    const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(3000) });
    const body = await res.json();
    return { statusCode: res.status, body };
  } catch (error) {
    return {
      statusCode: 0,
      body: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const rows = readNetstatRows();
const web = listeningAddresses(rows, WEB_PORT);
const server = listeningAddresses(rows, SERVER_PORT);
const reasons = [];

for (const [label, port, addresses] of [
  ['web', WEB_PORT, web],
  ['server', SERVER_PORT, server],
]) {
  if (addresses.length === 0) {
    reasons.push(`nothing listening on ${port}`);
    continue;
  }
  for (const address of addresses) {
    if (address !== `127.0.0.1:${port}`) {
      reasons.push(`${label} listener ${address} is not bound to 127.0.0.1:${port}`);
    }
  }
}

const health = await readHealth();
const healthBody = health.body;
const healthOk =
  health.statusCode === 200 &&
  typeof healthBody === 'object' &&
  healthBody !== null &&
  healthBody.status === 'ok' &&
  healthBody.service === 'musicflxrid';
if (!healthOk) {
  reasons.push(
    `GET ${HEALTH_URL} did not return ok: ${health.error ?? `HTTP ${health.statusCode}`}`,
  );
}

const result = {
  ok: reasons.length === 0,
  listeners: { web, server },
  health: {
    statusCode: health.statusCode,
    body: health.body,
    error: health.error ?? null,
  },
  reasons,
};

process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1));
