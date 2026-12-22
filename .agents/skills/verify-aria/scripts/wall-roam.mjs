import { existsSync, mkdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { chromium } from 'playwright';
import {
  HEALTH_URL,
  READY_TIMEOUT_MS,
  WEB_URL,
  startDev,
  waitForHttp,
} from '../../../../tests/e2e/lib/run-dev.mjs';

const CHANNELS = ['chrome', 'msedge'];
const FPS_LIMIT = 55;
const skillDir = fileURLToPath(new URL('..', import.meta.url));
const artifactsDir = join(skillDir, 'artifacts');

async function launchBrowser() {
  let lastError;
  for (const channel of CHANNELS) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`no browser channel: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

function isNoise(text, url) {
  if (url.endsWith('/favicon.ico')) return true;
  if (text.includes('fake.invalid')) return true;
  if (text.includes('broken-cover') || url.includes('broken-cover')) return true;
  if (url.includes('/api/cover') && text.includes('400')) return true;
  return false;
}

async function readState(page) {
  return page.evaluate(() => {
    const wall = globalThis.window.__wallProbe;
    return {
      angle: wall?.angle ?? null,
      focusIndex: wall?.focusIndex ?? null,
      focusAngle: wall?.focusAngle ?? null,
      focusOutlined: wall?.focusOutlined ?? false,
      focusVisible: wall?.focusVisible ?? false,
      transitioning: wall?.transitioning ?? false,
      transitionProgress: wall?.transitionProgress ?? 0,
      events: globalThis.window.__roamEvents?.length ?? 0,
    };
  });
}

async function waitForMount(page) {
  await page.waitForFunction(
    () => (globalThis.window.__wallProbe?.cardCount ?? 0) === 2000,
    null,
    { timeout: 30_000, polling: 50 },
  );
  await page.waitForTimeout(1200);
}

async function installEvents(page) {
  await page.evaluate(() => {
    globalThis.window.__roamEvents = [];
    globalThis.window.__roamPointerId = null;
    globalThis.window.addEventListener(
      'pointerdown',
      (event) => {
        if (event.isPrimary) globalThis.window.__roamPointerId = event.pointerId;
      },
      { capture: true },
    );
    globalThis.window.addEventListener('wall:focuschange', (event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      globalThis.window.__roamEvents.push({
        index: typeof detail?.index === 'number' ? detail.index : null,
        at: performance.now(),
      });
    });
  });
}

async function waitForSettle(page, minEvents) {
  await page.waitForFunction(
    (expected) => {
      const wall = globalThis.window.__wallProbe;
      const events = globalThis.window.__roamEvents?.length ?? 0;
      return (
        events >= expected &&
        wall?.transitioning === false &&
        wall?.transitionProgress === 1 &&
        wall?.focusOutlined === true &&
        wall?.focusVisible === true
      );
    },
    minEvents,
    { timeout: 6_000, polling: 25 },
  );
}

function summarizeClickTrace(beforeAngle, frames) {
  let previous = beforeAngle;
  let forwardSteps = 0;
  let backwardSteps = 0;
  let pathDegrees = 0;
  let transitionRuns = 0;
  let active = false;
  for (const frame of frames) {
    if (frame.angle !== null && previous !== null) {
      const delta = (((frame.angle - previous + 540) % 360) + 360) % 360 - 180;
      if (delta > 0.5) forwardSteps += 1;
      if (delta < -0.5) backwardSteps += 1;
      if (Math.abs(delta) > 0.5) pathDegrees += Math.abs(delta);
      previous = frame.angle;
    }
    if (frame.transitioning && !active) transitionRuns += 1;
    active = frame.transitioning;
  }
  return {
    transitionRuns,
    forwardSteps,
    backwardSteps,
    pathDegrees: Math.round(pathDegrees * 100) / 100,
    continuousDirection: forwardSteps === 0 || backwardSteps === 0,
  };
}

async function findClickableLabel(page, excludeIndex, minColumnGap) {
  return page.evaluate(
    ({ excluded, gap }) => {
      const probe = globalThis.window.__wallProbe;
      const current = probe?.focusIndex ?? 0;
      const labels = [...document.querySelectorAll('.wall-card-label')];
      const candidates = [];
      for (const node of labels) {
        if (!(node instanceof HTMLElement) || node.style.display === 'none') continue;
        const index = Number(node.dataset.index);
        if (!Number.isFinite(index) || index === excluded) continue;
        if (Math.abs(Math.floor(index / 5) - Math.floor(current / 5)) < gap) continue;
        const transform = globalThis.getComputedStyle(node).transform;
        if (transform === '' || transform === 'none') continue;
        let matrix;
        try {
          matrix = new DOMMatrix(transform);
        } catch {
          continue;
        }
        const point = matrix.transformPoint(new DOMPoint(128, 128));
        if (point.x < 80 || point.x > 1200 || point.y < 90 || point.y > 700) continue;
        const hit = document.elementFromPoint(point.x, point.y);
        if (!(hit instanceof HTMLCanvasElement)) continue;
        candidates.push({
          index,
          x: point.x,
          y: point.y,
          title: node.querySelector('.wall-card-label__title')?.textContent ?? '',
        });
      }
      candidates.sort((a, b) => Math.abs(a.x - 640) - Math.abs(b.x - 640));
      return candidates[0] ?? null;
    },
    { excluded: excludeIndex, gap: minColumnGap },
  );
}

async function run() {
  const dataDir = await mkdtemp(join(tmpdir(), 'mfr-wall-roam-'));
  const dev = startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    scenario: 'wall-roam',
    fpsLimit: FPS_LIMIT,
    fling: null,
    sustainedDrag: null,
    blurCancel: null,
    foreignPointerCancel: null,
    finalReleaseStep: null,
    tap: null,
    cardClick: null,
    wheelHorizontal: null,
    wheelVertical: null,
    dynamicReducedMotion: null,
    reducedMotion: null,
    consoleErrors: [],
    evidence: ['artifacts/wall-roam.png', 'artifacts/wall-roam-drag.png'],
    evidenceExists: false,
  };
  let browser;

  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    const [webReady, healthReady] = await Promise.all([
      waitForHttp(WEB_URL, { deadline, child: dev.child }),
      waitForHttp(HEALTH_URL, { deadline, child: dev.child }),
    ]);
    if (webReady === null || healthReady === null) throw new Error('dev server did not become ready');
    mkdirSync(artifactsDir, { recursive: true });

    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const url = message.location()?.url ?? '';
      if (isNoise(message.text(), url)) return;
      result.consoleErrors.push(`${message.text()} ${url}`);
    });
    page.on('pageerror', (error) => result.consoleErrors.push(error.message));
    await page.goto(`${WEB_URL}?fixture=2000&probe=1`, { waitUntil: 'commit' });
    await waitForMount(page);
    await installEvents(page);

    // A fast left drag turns the wall forward, clears focus while moving, and coasts after release.
    const beforeDrag = await readState(page);
    await page.mouse.move(900, 400);
    await page.mouse.down();
    for (let step = 1; step <= 4; step += 1) {
      await page.mouse.move(900 - step * 100, 400);
      await page.waitForTimeout(16);
    }
    const duringDrag = await readState(page);
    await page.mouse.move(500, 400);
    await page.waitForTimeout(12);
    await page.mouse.move(300, 400);
    await page.mouse.up();
    const release = await readState(page);
    await page.waitForTimeout(90);
    const coasting = await readState(page);
    await waitForSettle(page, beforeDrag.events + 1);
    const afterFling = await readState(page);
    result.fling = {
      beforeAngle: beforeDrag.angle,
      duringAngle: duringDrag.angle,
      releaseAngle: release.angle,
      coastAngle: coasting.angle,
      finalAngle: afterFling.angle,
      changedDuringDrag: duringDrag.angle !== beforeDrag.angle,
      focusClearedDuringDrag:
        duringDrag.focusOutlined === false && duringDrag.transitioning === false,
      focusUnchangedDuringDrag: duringDrag.focusIndex === beforeDrag.focusIndex,
      eventsDuringDrag: duringDrag.events - beforeDrag.events,
      inertiaAfterRelease: afterFling.angle > release.angle,
      focusSettled: afterFling.focusOutlined && afterFling.focusVisible,
      focusEventsAfterRelease: afterFling.events - beforeDrag.events,
    };

    // A sustained drag measures the frame rate while the wall follows the pointer.
    const beforeSustained = await readState(page);
    await page.evaluate(() => {
      const frames = { times: [], running: true };
      globalThis.window.__roamFrames = frames;
      const tick = (time) => {
        if (!frames.running) return;
        frames.times.push(time);
        globalThis.window.requestAnimationFrame(tick);
      };
      globalThis.window.requestAnimationFrame(tick);
    });
    await page.mouse.move(950, 400);
    await page.mouse.down();
    let dragShot = false;
    for (let step = 1; step <= 32; step += 1) {
      await page.mouse.move(950 - step * 18.75, 400 + (step % 3) * 2);
      await page.waitForTimeout(20);
      if (step === 8 && !dragShot) {
        dragShot = true;
        await page.screenshot({ path: join(artifactsDir, 'wall-roam-drag.png') });
      }
    }
    const frameReport = await page.evaluate(() => {
      const frames = globalThis.window.__roamFrames;
      frames.running = false;
      const times = frames.times;
      const spanMs = times.length >= 2 ? times[times.length - 1] - times[0] : 0;
      return { frames: times.length, spanMs };
    });
    const duringSustained = await readState(page);
    await page.mouse.up();
    await waitForSettle(page, beforeSustained.events + 1);
    const afterSustained = await readState(page);
    result.sustainedDrag = {
      frames: frameReport.frames,
      spanMs: Math.round(frameReport.spanMs),
      fps:
        frameReport.spanMs > 0
          ? Math.round((frameReport.frames / frameReport.spanMs) * 1000 * 100) / 100
          : null,
      changedDuringDrag: duringSustained.angle !== beforeSustained.angle,
      focusClearedDuringDrag: duringSustained.focusOutlined === false,
      focusSettled: afterSustained.focusOutlined && afterSustained.focusVisible,
      focusEvents: afterSustained.events - beforeSustained.events,
    };

    // Losing the window during a drag must finish the gesture and refocus the
    // nearest card instead of leaving the wall stuck in a half-finished roam.
    const beforeBlur = await readState(page);
    await page.mouse.move(820, 400);
    await page.mouse.down();
    for (let step = 1; step <= 5; step += 1) {
      await page.mouse.move(820 - step * 30, 400);
      await page.waitForTimeout(16);
    }
    const duringBlur = await readState(page);
    await page.evaluate(() => {
      globalThis.window.dispatchEvent(new Event('blur'));
    });
    await waitForSettle(page, beforeBlur.events + 1);
    const afterBlur = await readState(page);
    await page.mouse.up();
    await page.waitForTimeout(180);
    const afterBlurRelease = await readState(page);
    result.blurCancel = {
      changedDuringDrag: duringBlur.angle !== beforeBlur.angle,
      focusClearedDuringDrag:
        duringBlur.focusOutlined === false && duringBlur.transitioning === false,
      events: afterBlur.events - beforeBlur.events,
      focusSettled:
        afterBlur.focusOutlined && afterBlur.focusVisible && afterBlur.transitioning === false,
      stableAfterRelease:
        afterBlurRelease.angle === afterBlur.angle &&
        afterBlurRelease.focusIndex === afterBlur.focusIndex &&
        afterBlurRelease.events === afterBlur.events &&
        afterBlurRelease.transitioning === false,
    };

    // A second touch/stylus pointer must not finish the active primary drag.
    const beforeForeignPointer = await readState(page);
    await page.mouse.move(840, 400);
    await page.mouse.down();
    for (let step = 1; step <= 5; step += 1) {
      await page.mouse.move(840 - step * 24, 400);
      await page.waitForTimeout(16);
    }
    const duringForeignPointer = await readState(page);
    await page.evaluate(() => {
      globalThis.window.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          buttons: 0,
          clientX: 80,
          clientY: 80,
          isPrimary: false,
          pointerId: 99,
          pointerType: 'touch',
        }),
      );
    });
    await page.waitForTimeout(60);
    const afterForeignPointer = await readState(page);
    await page.mouse.up();
    await waitForSettle(page, beforeForeignPointer.events + 1);
    const afterForeignSettle = await readState(page);
    result.foreignPointerCancel = {
      ignoredDuringDrag:
        afterForeignPointer.angle === duringForeignPointer.angle &&
        afterForeignPointer.focusOutlined === false &&
        afterForeignPointer.transitioning === false &&
        afterForeignPointer.events === duringForeignPointer.events,
      settledOnPrimaryRelease:
        afterForeignSettle.events === beforeForeignPointer.events + 1 &&
        afterForeignSettle.focusOutlined &&
        afterForeignSettle.focusVisible &&
        afterForeignSettle.transitioning === false,
    };

    // Some pointers report their last travel only in pointerup. Apply that
    // final delta before settling so a held-then-fast release still follows
    // the pointer instead of dropping the last few hundred pixels.
    const beforeFinalStep = await readState(page);
    await page.mouse.move(820, 400);
    await page.mouse.down();
    const finalPointerId = await page.evaluate(() => globalThis.window.__roamPointerId);
    await page.mouse.move(780, 400);
    await page.waitForTimeout(110);
    await page.evaluate((pointerId) => {
      globalThis.window.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          button: 0,
          buttons: 0,
          clientX: 520,
          clientY: 400,
          isPrimary: true,
          pointerId,
          pointerType: 'mouse',
        }),
      );
    }, finalPointerId);
    await waitForSettle(page, beforeFinalStep.events + 1);
    const afterFinalStep = await readState(page);
    await page.mouse.up();
    const beforeColumn = Math.floor((beforeFinalStep.focusIndex ?? 0) / 5);
    const expectedFinalIndex = ((beforeColumn + 1) % 400) * 5 + 2;
    result.finalReleaseStep = {
      beforeIndex: beforeFinalStep.focusIndex,
      expectedIndex: expectedFinalIndex,
      focusIndex: afterFinalStep.focusIndex,
      matched: afterFinalStep.focusIndex === expectedFinalIndex,
    };

    // A move below the five pixel threshold stays a click and keeps the current focus while moving.
    const beforeTap = await readState(page);
    await page.mouse.move(640, 400);
    await page.mouse.down();
    await page.mouse.move(637, 400);
    const midTap = await readState(page);
    await page.mouse.up();
    await page.waitForTimeout(40);
    const afterTap = await readState(page);
    result.tap = {
      events: afterTap.events - beforeTap.events,
      stayedFocusedDuringMove: midTap.focusOutlined && midTap.transitioning === false,
      focusIndex: afterTap.focusIndex,
      focusIndexUnchanged: afterTap.focusIndex === beforeTap.focusIndex,
      focusOutlined: afterTap.focusOutlined,
    };

    // A real click on another visible card still rotates once to that card and settles.
    const target = await findClickableLabel(page, afterTap.focusIndex, 2);
    if (target === null) throw new Error('no visible card label found for click test');
    const beforeClick = await readState(page);
    await page.evaluate(() => {
      const trace = { running: true, frames: [] };
      globalThis.window.__roamClickTrace = trace;
      const tick = (at) => {
        if (!trace.running) return;
        const wall = globalThis.window.__wallProbe;
        trace.frames.push({
          at,
          angle: wall?.angle ?? null,
          transitioning: wall?.transitioning ?? false,
        });
        globalThis.window.requestAnimationFrame(tick);
      };
      globalThis.window.requestAnimationFrame(tick);
    });
    await page.mouse.click(target.x, target.y);
    const clicked = await readState(page);
    await waitForSettle(page, beforeClick.events + 1);
    const afterClick = await readState(page);
    await page.waitForTimeout(180);
    const afterClickWait = await readState(page);
    const clickTrace = await page.evaluate(() => {
      const trace = globalThis.window.__roamClickTrace;
      trace.running = false;
      return trace.frames;
    });
    const clickSweep = summarizeClickTrace(beforeClick.angle, clickTrace);
    result.cardClick = {
      targetIndex: target.index,
      targetTitle: target.title,
      focusIndex: afterClick.focusIndex,
      events: afterClick.events - beforeClick.events,
      rotationStarted: clicked.transitioning || clicked.focusIndex === target.index,
      angleChanged: afterClick.angle !== beforeClick.angle,
      focusSettled: afterClick.focusOutlined && afterClick.focusVisible && !afterClick.transitioning,
      ...clickSweep,
      stableAfterSettle:
        afterClickWait.angle === afterClick.angle &&
        afterClickWait.focusIndex === afterClick.focusIndex &&
        afterClickWait.events === afterClick.events &&
        !afterClickWait.transitioning,
    };

    // Horizontal wheel / trackpad scroll and plain vertical wheel both turn the wall with inertia.
    const beforeWheelX = await readState(page);
    await page.mouse.move(640, 400);
    await page.mouse.wheel(800, 0);
    const immediateWheelX = await readState(page);
    await waitForSettle(page, beforeWheelX.events + 1);
    const afterWheelX = await readState(page);
    result.wheelHorizontal = {
      beforeAngle: beforeWheelX.angle,
      immediateAngle: immediateWheelX.angle,
      finalAngle: afterWheelX.angle,
      turned: afterWheelX.angle > beforeWheelX.angle,
      inertiaAfterWheel: afterWheelX.angle > immediateWheelX.angle,
      focusEvents: afterWheelX.events - beforeWheelX.events,
      focusSettled: afterWheelX.focusOutlined && afterWheelX.focusVisible,
    };

    const beforeWheelY = await readState(page);
    await page.mouse.wheel(0, 800);
    const immediateWheelY = await readState(page);
    await waitForSettle(page, beforeWheelY.events + 1);
    const afterWheelY = await readState(page);
    result.wheelVertical = {
      beforeAngle: beforeWheelY.angle,
      immediateAngle: immediateWheelY.angle,
      finalAngle: afterWheelY.angle,
      turned: afterWheelY.angle > beforeWheelY.angle,
      inertiaAfterWheel: afterWheelY.angle > immediateWheelY.angle,
      focusEvents: afterWheelY.events - beforeWheelY.events,
      focusSettled: afterWheelY.focusOutlined && afterWheelY.focusVisible,
    };
    await page.screenshot({ path: join(artifactsDir, 'wall-roam.png') });
    result.evidenceExists =
      existsSync(join(artifactsDir, 'wall-roam.png')) &&
      existsSync(join(artifactsDir, 'wall-roam-drag.png'));

    // A preference change while a transition is already running must finish
    // that transition immediately, not wait for the next page mount.
    const beforeDynamicReducedMotion = await readState(page);
    const dynamicTarget = (beforeDynamicReducedMotion.focusIndex ?? 0) + 1;
    await page.evaluate((index) => globalThis.window.__wallProbe?.setFocus(index), dynamicTarget);
    await page.waitForFunction(
      () => globalThis.window.__wallProbe?.transitioning === true,
      null,
      { timeout: 1000, polling: 10 },
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(
      (expectedIndex) => {
        const wall = globalThis.window.__wallProbe;
        return (
          wall?.focusIndex === expectedIndex &&
          wall.transitioning === false &&
          wall.transitionProgress === 1 &&
          wall.focusOutlined === true &&
          wall.focusVisible === true
        );
      },
      dynamicTarget,
      { timeout: 1000, polling: 10 },
    );
    const afterDynamicReducedMotion = await readState(page);
    result.dynamicReducedMotion = {
      targetIndex: dynamicTarget,
      focusIndex: afterDynamicReducedMotion.focusIndex,
      transitionCompleted:
        afterDynamicReducedMotion.focusIndex === dynamicTarget &&
        afterDynamicReducedMotion.transitioning === false &&
        afterDynamicReducedMotion.focusOutlined &&
        afterDynamicReducedMotion.focusVisible,
    };
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // Reduced motion keeps direct dragging but lands focus immediately with no coasting.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload({ waitUntil: 'commit' });
    await waitForMount(page);
    await installEvents(page);
    const beforeReduced = await readState(page);
    await page.mouse.move(760, 400);
    await page.mouse.down();
    for (let step = 1; step <= 4; step += 1) {
      await page.mouse.move(760 - step * 75, 400);
      await page.waitForTimeout(12);
    }
    const duringReduced = await readState(page);
    await page.mouse.up();
    const releasedReduced = await readState(page);
    await page.waitForTimeout(180);
    const afterReduced = await readState(page);
    result.reducedMotion = {
      beforeAngle: beforeReduced.angle,
      duringAngle: duringReduced.angle,
      releaseAngle: releasedReduced.angle,
      laterAngle: afterReduced.angle,
      changedDuringDrag: duringReduced.angle !== beforeReduced.angle,
      noInertia: afterReduced.angle === releasedReduced.angle,
      focusedImmediately:
        releasedReduced.focusOutlined &&
        releasedReduced.focusVisible &&
        releasedReduced.transitioning === false,
      focusEvents: afterReduced.events - beforeReduced.events,
    };

    result.ok =
      result.fling.changedDuringDrag &&
      result.fling.focusClearedDuringDrag &&
      result.fling.focusUnchangedDuringDrag &&
      result.fling.eventsDuringDrag === 0 &&
      result.fling.inertiaAfterRelease &&
      result.fling.focusSettled &&
      result.fling.focusEventsAfterRelease === 1 &&
      result.sustainedDrag.changedDuringDrag &&
      result.sustainedDrag.focusClearedDuringDrag &&
      result.sustainedDrag.focusSettled &&
      result.sustainedDrag.focusEvents === 1 &&
      result.sustainedDrag.fps !== null &&
      result.sustainedDrag.fps >= FPS_LIMIT &&
      result.blurCancel.changedDuringDrag &&
      result.blurCancel.focusClearedDuringDrag &&
      result.blurCancel.events === 1 &&
      result.blurCancel.focusSettled &&
      result.blurCancel.stableAfterRelease &&
      result.foreignPointerCancel.ignoredDuringDrag &&
      result.foreignPointerCancel.settledOnPrimaryRelease &&
      result.finalReleaseStep.matched &&
      result.tap.events === 1 &&
      result.tap.stayedFocusedDuringMove &&
      result.tap.focusIndexUnchanged &&
      result.tap.focusOutlined &&
      result.cardClick.focusIndex === result.cardClick.targetIndex &&
      result.cardClick.events === 1 &&
      result.cardClick.angleChanged &&
      result.cardClick.focusSettled &&
      result.cardClick.transitionRuns === 1 &&
      result.cardClick.continuousDirection &&
      result.cardClick.stableAfterSettle &&
      result.wheelHorizontal.turned &&
      result.wheelHorizontal.inertiaAfterWheel &&
      result.wheelHorizontal.focusEvents === 1 &&
      result.wheelHorizontal.focusSettled &&
      result.wheelVertical.turned &&
      result.wheelVertical.inertiaAfterWheel &&
      result.wheelVertical.focusEvents === 1 &&
      result.wheelVertical.focusSettled &&
      result.dynamicReducedMotion.transitionCompleted &&
      result.reducedMotion.changedDuringDrag &&
      result.reducedMotion.noInertia &&
      result.reducedMotion.focusedImmediately &&
      result.reducedMotion.focusEvents === 1 &&
      result.consoleErrors.length === 0 &&
      result.evidenceExists;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    if (browser !== undefined) await browser.close().catch(() => {});
    dev.stop();
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
  process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1));
}

void run();
