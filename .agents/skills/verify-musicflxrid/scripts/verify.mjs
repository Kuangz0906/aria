import { existsSync, mkdirSync } from 'node:fs';
import { copyFile, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import {
  HEALTH_URL,
  READY_TIMEOUT_MS,
  WEB_URL,
  startDev,
  waitForHttp,
} from '../../../../tests/e2e/lib/run-dev.mjs';

const CONNECTED_TEXT = '本地服务已连接';
const STATUS_TIMEOUT_MS = 15_000;
const CHANNELS = ['chrome', 'msedge'];
const skillDir = fileURLToPath(new URL('..', import.meta.url));
const artifactsDir = join(skillDir, 'artifacts');
const screenshotPath = join(artifactsDir, 'boot.png');
const qrScreenshotPath = join(artifactsDir, 'qr-show.png');
const QR_SHOW_LIMIT_MS = 2000;
const CREDENTIAL_NOTE = '登录凭证仅保存在你的本机';
const usage =
  'node .agents/skills/verify-musicflxrid/scripts/verify.mjs boot | app --scenario qr-show';

async function snapshotDir(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  const parts = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const parent = entry.parentPath ?? dir;
    const full = join(parent, entry.name);
    const info = await stat(full);
    parts.push(`${full.slice(dir.length)}:${info.size}:${info.mtimeMs}`);
  }
  parts.sort();
  return parts.join('|');
}

async function launchBrowser() {
  let lastError;
  for (const channel of CHANNELS) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(
    `no Playwright browser channel launched: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

async function runBoot() {
  const dev = startDev();
  const result = {
    ok: false,
    scenario: 'boot',
    status: null,
    interactiveMs: null,
    health: null,
    evidence: 'artifacts/boot.png',
    evidenceExists: false,
  };
  let browser;

  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    const [webReady, healthReady] = await Promise.all([
      waitForHttp(WEB_URL, { deadline, child: dev.child }),
      waitForHttp(HEALTH_URL, { deadline, child: dev.child }),
    ]);
    if (webReady === null || healthReady === null) {
      throw new Error('dev server did not become ready');
    }

    browser = await launchBrowser();
    const page = await browser.newPage();
    await page.goto(WEB_URL, { waitUntil: 'commit' });
    await page.waitForFunction(
      (expected) => {
        const el = globalThis.document.querySelector('#server-status');
        if (el === null || el.textContent?.trim() !== expected) return false;
        globalThis.__interactiveMs = globalThis.performance.now();
        return true;
      },
      CONNECTED_TEXT,
      { timeout: STATUS_TIMEOUT_MS, polling: 50 },
    );
    result.status = CONNECTED_TEXT;
    result.interactiveMs = Math.round(await page.evaluate(() => globalThis.__interactiveMs));

    const health = await page.evaluate(async () => {
      const res = await globalThis.fetch('/api/health');
      return { statusCode: res.status, body: await res.json() };
    });
    result.health = health;

    mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: screenshotPath });

    const body = health.body;
    result.ok =
      health.statusCode === 200 &&
      typeof body === 'object' &&
      body !== null &&
      body.status === 'ok' &&
      body.service === 'musicflxrid' &&
      result.interactiveMs > 0;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    if (browser !== undefined) {
      await browser.close().catch(() => {});
    }
    dev.stop();
  }

  result.evidenceExists = existsSync(screenshotPath);
  result.ok = result.ok && result.evidenceExists;
  return result;
}

async function runQrShow() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-qr-show-'));
  const stageDir = await mkdtemp(join(tmpdir(), 'mfr-qr-show-stage-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    scenario: 'qr-show',
    qrShowMs: null,
    limitMs: QR_SHOW_LIMIT_MS,
    credentialNoteVisible: false,
    countdownVisible: false,
    neteaseDisabled: false,
    modalClosed: false,
    dataUnchangedAfterCancel: false,
    vaultBinAbsent: false,
    evidence: 'artifacts/qr-show.png',
    evidenceExists: false,
  };
  let browser;

  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    const [webReady, healthReady] = await Promise.all([
      waitForHttp(WEB_URL, { deadline, child: dev.child }),
      waitForHttp(HEALTH_URL, { deadline, child: dev.child }),
    ]);
    if (webReady === null || healthReady === null) {
      throw new Error('dev server did not become ready');
    }

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(WEB_URL, { waitUntil: 'commit' });
    await page.waitForFunction(
      (expected) => globalThis.document.querySelector('#server-status')?.textContent?.trim() === expected,
      CONNECTED_TEXT,
      { timeout: STATUS_TIMEOUT_MS, polling: 50 },
    );

    await page.locator('button.account-entry').click();
    const beforeData = await snapshotDir(dataDir);
    const qqButton = page.locator('button.bind-platform', { hasText: 'QQ 音乐' });
    await qqButton.waitFor({ state: 'visible', timeout: 5000 });
    const netease = page.locator('button.bind-platform', { hasText: '网易云音乐' });
    result.neteaseDisabled = await netease.isDisabled();

    const startedAt = Date.now();
    await qqButton.click();
    await page.waitForFunction(
      () => {
        const img = globalThis.document.querySelector('img[data-qr="visible"]');
        return img instanceof globalThis.HTMLImageElement && img.complete && img.naturalWidth > 0;
      },
      null,
      { timeout: 30_000, polling: 20 },
    );
    result.qrShowMs = Date.now() - startedAt;

    result.credentialNoteVisible = await page
      .locator('.bind-modal')
      .getByText(CREDENTIAL_NOTE, { exact: true })
      .isVisible();
    result.countdownVisible = await page.locator('[data-countdown]').isVisible();

    await page.evaluate(() => {
      const img = globalThis.document.querySelector('img[data-qr="visible"]');
      if (img instanceof globalThis.HTMLImageElement) img.style.filter = 'blur(14px)';
      const box = img?.closest('.bind-qr');
      if (box instanceof globalThis.HTMLElement) {
        const mask = globalThis.document.createElement('div');
        mask.textContent = '二维码已脱敏';
        mask.style.cssText =
          'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#111827;color:#e5e7eb;font-size:14px;border-radius:12px;';
        box.appendChild(mask);
      }
    });
    const stagedScreenshot = join(stageDir, 'qr-show.png');
    await page.screenshot({ path: stagedScreenshot });

    await page.locator('button[aria-label="关闭"]').click();
    await page.locator('.bind-modal').waitFor({ state: 'detached', timeout: 5000 });
    result.modalClosed = true;

    const afterData = await snapshotDir(dataDir);
    result.dataUnchangedAfterCancel = beforeData === afterData;
    result.vaultBinAbsent = !existsSync(join(dataDir, 'vault', 'vault.bin'));

    result.ok =
      result.qrShowMs <= QR_SHOW_LIMIT_MS &&
      result.credentialNoteVisible &&
      result.countdownVisible &&
      result.neteaseDisabled &&
      result.modalClosed &&
      result.dataUnchangedAfterCancel &&
      result.vaultBinAbsent;
    if (result.ok) {
      mkdirSync(artifactsDir, { recursive: true });
      await copyFile(stagedScreenshot, qrScreenshotPath);
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    if (browser !== undefined) {
      await browser.close().catch(() => {});
    }
    dev.stop();
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
    await rm(stageDir, { recursive: true, force: true }).catch(() => {});
  }

  result.evidenceExists = existsSync(qrScreenshotPath);
  result.ok = result.ok && result.evidenceExists;
  return result;
}

async function main() {
  const [scenario, ...rest] = process.argv.slice(2);
  const isQrShow =
    scenario === 'app' && rest.includes('--scenario') && rest.includes('qr-show');
  if (scenario !== 'boot' && !isQrShow) {
    const failure = {
      ok: false,
      scenario: scenario ?? null,
      error: `unknown scenario; usage: ${usage}`,
    };
    process.stdout.write(`${JSON.stringify(failure)}\n`, () => process.exit(1));
    return;
  }
  const result = scenario === 'boot' ? await runBoot() : await runQrShow();
  process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1));
}

await main();
