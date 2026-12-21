import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe } from 'vitest';
import { defineProviderContract } from '../../../tests/contract/suite.ts';
import type { Credential, ProviderAdapter } from '../types.ts';
import { createQqAdapter } from './adapter.ts';
import type { QqSidecarHandle } from './sidecar.ts';
import { spawnQqSidecar } from './sidecar.ts';

const enabled = process.env.MFR_QQ_REAL === '1';
const REPO_ROOT = fileURLToPath(new URL('../../../..', import.meta.url));
const DATA_DIR = join(REPO_ROOT, 'data');
const QR_FILE = join(DATA_DIR, 'qq-contract-qr.png');
const QR_DATA_URL_PREFIX = 'data:image/png;base64,';
const POLL_INTERVAL_MS = 1000;
const LOGIN_TIMEOUT_MS = 180_000;

function decodeQrPng(qrImage: string): Buffer {
  if (!qrImage.startsWith(QR_DATA_URL_PREFIX)) {
    throw new Error('QQ 登录二维码不是 PNG data URL');
  }
  return Buffer.from(qrImage.slice(QR_DATA_URL_PREFIX.length), 'base64');
}

function writeQrFile(png: Buffer): string {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(QR_FILE, png);
  return QR_FILE;
}

function openQrFile(path: string): void {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', path], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
    return;
  }
  const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawn(command, [path], { stdio: 'ignore', detached: true }).unref();
}

async function waitForCredential(adapter: ProviderAdapter, key: string): Promise<Credential> {
  const deadline = Date.now() + LOGIN_TIMEOUT_MS;
  let lastStatus = '';
  while (Date.now() < deadline) {
    const result = await adapter.pollLoginQr(key);
    if (result.status !== lastStatus) {
      console.log(`QQ 登录状态: ${result.status}`);
      lastStatus = result.status;
    }
    if (result.status === 'confirmed') {
      return result.credential;
    }
    if (result.status === 'expired' || result.status === 'failed') {
      throw new Error(`QQ 扫码登录未成功: ${result.status}`);
    }
    await delay(POLL_INTERVAL_MS);
  }
  throw new Error('QQ 扫码登录超时（180 秒）');
}

(enabled ? describe : describe.skip)('qq real provider contract', () => {
  let handle: QqSidecarHandle | null = null;
  let credential: Credential | null = null;

  beforeAll(async () => {
    const spawned = await spawnQqSidecar();
    handle = spawned;
    const loginAdapter = createQqAdapter({ transport: spawned.transport, minIntervalMs: 0 });
    const qr = await loginAdapter.createLoginQr();
    const qrPath = writeQrFile(decodeQrPng(qr.qrImage));
    console.log(`请用手机 QQ 扫描二维码: ${qrPath}`);
    openQrFile(qrPath);
    credential = await waitForCredential(loginAdapter, qr.key);
  }, 240_000);

  afterAll(async () => {
    const active = handle;
    handle = null;
    if (active !== null) {
      await active.close();
    }
  });

  defineProviderContract('qq (real)', (options) => {
    const active = handle;
    if (active === null) {
      throw new Error('QQ 侧车尚未启动');
    }
    const confirmed = credential;
    if (confirmed === null) {
      throw new Error('QQ 扫码登录尚未完成');
    }
    return createQqAdapter({
      transport: active.transport,
      minIntervalMs: 0,
      fault: options?.fault,
      preAuthenticatedCredential: confirmed,
    });
  });
});
