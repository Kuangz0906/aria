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
      trackCount: wall?.trackCount ?? null,
      focusIndex: wall?.focusIndex ?? null,
      focusAngle: wall?.focusAngle ?? null,
      focusOutlined: wall?.focusOutlined ?? false,
      focusVisible: wall?.focusVisible ?? false,
      transitioning: wall?.transitioning ?? false,
      transitionProgress: wall?.transitionProgress ?? 0,
      roamPhase: wall?.roamPhase ?? 'idle',
      roamTargetIndex: wall?.roamTargetIndex ?? null,
      roamVelocity: wall?.roamVelocity ?? 0,
      roamReleaseVelocity: wall?.roamReleaseVelocity ?? 0,
      dragInputSamples: wall?.dragInputSamples ?? 0,
      dragBatchFrames: wall?.dragBatchFrames ?? 0,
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

async function waitForRoamSettle(page, minEvents) {
  await page.waitForFunction(
    (expected) => {
      const wall = globalThis.window.__wallProbe;
      const events = globalThis.window.__roamEvents?.length ?? 0;
      return (
        events >= expected &&
        wall?.transitioning === false &&
        wall?.transitionProgress === 1 &&
        wall?.roamPhase === 'idle' &&
        wall?.focusOutlined === false &&
        wall?.focusVisible === true
      );
    },
    minEvents,
    { timeout: 6_000, polling: 25 },
  );
}

async function waitForFocusSettle(page, minEvents) {
  await page.waitForFunction(
    (expected) => {
      const wall = globalThis.window.__wallProbe;
      const events = globalThis.window.__roamEvents?.length ?? 0;
      return (
        events >= expected &&
        wall?.transitioning === false &&
        wall?.transitionProgress === 1 &&
        wall?.roamPhase === 'idle' &&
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
  const reuseDev = process.env.MFR_REUSE_DEV === '1';
  const dev = reuseDev ? null : startDev({ env: { MFR_DATA_DIR: dataDir } });
  const result = {
    ok: false,
    scenario: 'wall-roam',
    fpsLimit: FPS_LIMIT,
    fling: null,
    sustainedDrag: null,
    coalescedBatching: null,
    blurCancel: null,
    foreignPointerCancel: null,
    finalReleaseStep: null,
    tap: null,
    cardClick: null,
    interrupt: null,
    keyboardOwnership: null,
    pendingClickCanceledByKey: null,
    pendingClickCanceledByFocus: null,
    keyboardInterruptsSettle: null,
    overlayReleaseIgnored: null,
    capturedPointerReleaseIgnored: null,
    wheelHorizontal: null,
    wheelVertical: null,
    pendingClickCanceledByWheel: null,
    dynamicReducedMotion: null,
    dynamicMagneticReducedMotion: null,
    noTrackSettle: null,
    reducedMotion: null,
    consoleErrors: [],
    evidence: [
      'artifacts/wall-roam.png',
      'artifacts/wall-roam-drag.png',
      'artifacts/wall-roam-click.png',
    ],
    evidenceExists: false,
  };
  let browser;

  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    const [webReady, healthReady] = await Promise.all([
      waitForHttp(WEB_URL, { deadline, child: dev?.child }),
      waitForHttp(HEALTH_URL, { deadline, child: dev?.child }),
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
    await page.evaluate(() => {
      const trace = { running: true, frames: [] };
      globalThis.window.__roamFlingTrace = trace;
      const tick = (at) => {
        if (!trace.running) return;
        const wall = globalThis.window.__wallProbe;
        trace.frames.push({
          at,
          angle: wall?.angle ?? null,
          phase: wall?.roamPhase ?? 'idle',
          focusOutlined: wall?.focusOutlined ?? false,
          velocity: wall?.roamVelocity ?? 0,
          transitioning: wall?.transitioning ?? false,
        });
        globalThis.window.requestAnimationFrame(tick);
      };
      globalThis.window.requestAnimationFrame(tick);
    });
    await page.mouse.move(900, 400);
    await page.mouse.down();
    for (let step = 1; step <= 4; step += 1) {
      await page.mouse.move(900 - step * 100, 400);
      await page.waitForTimeout(16);
    }
    const duringDrag = await readState(page);
    await page.mouse.move(460, 400);
    await page.waitForTimeout(8);
    await page.mouse.move(380, 400);
    await page.waitForTimeout(8);
    await page.mouse.move(300, 400);
    await page.mouse.up();
    const release = await readState(page);
    await page.waitForTimeout(90);
    const coasting = await readState(page);
    await waitForRoamSettle(page, beforeDrag.events + 1);
    const afterFling = await readState(page);
    await page.waitForTimeout(180);
    const afterFlingWait = await readState(page);
    const flingTrace = await page.evaluate(() => {
      const trace = globalThis.window.__roamFlingTrace;
      trace.running = false;
      const settling = trace.frames.filter((frame) => frame.phase === 'settling');
      return {
        settlingFrames: settling.length,
        settlingMs:
          settling.length > 1 ? settling[settling.length - 1].at - settling[0].at : 0,
        peakVelocity: settling.reduce((peak, frame) => Math.max(peak, Math.abs(frame.velocity)), 0),
        allUnfocused: settling.every((frame) => frame.focusOutlined === false),
        allTransitionsOff: settling.every((frame) => frame.transitioning === false),
      };
    });
    result.fling = {
      beforeAngle: beforeDrag.angle,
      duringAngle: duringDrag.angle,
      releaseAngle: release.angle,
      coastAngle: coasting.angle,
      finalAngle: afterFling.angle,
      releaseVelocity: release.roamVelocity,
      releaseInitialVelocity: release.roamReleaseVelocity,
      releaseTargetIndex: release.roamTargetIndex,
      coastVelocity: coasting.roamVelocity,
      settlingPeakVelocity: flingTrace.peakVelocity,
      settlingMs: Math.round(flingTrace.settlingMs),
      coastTargetIndex: coasting.roamTargetIndex,
      changedDuringDrag: duringDrag.angle !== beforeDrag.angle,
      focusClearedDuringDrag:
        duringDrag.focusOutlined === false && duringDrag.transitioning === false,
      focusUnchangedDuringDrag: duringDrag.focusIndex === beforeDrag.focusIndex,
      eventsDuringDrag: duringDrag.events - beforeDrag.events,
      inertiaAfterRelease: afterFling.angle > release.angle,
      focusParkedAfterRelease: afterFling.focusOutlined === false && afterFling.focusVisible === true,
      focusEventsAfterRelease: afterFling.events - beforeDrag.events,
      magneticSettling:
        release.roamPhase === 'settling' &&
        coasting.roamPhase === 'settling' &&
        coasting.transitioning === false,
      noFocusDuringSettle:
        flingTrace.settlingFrames >= 3 &&
        flingTrace.allUnfocused &&
        flingTrace.allTransitionsOff,
      noTransitionDuringSpring:
        flingTrace.settlingFrames >= 3 && flingTrace.allTransitionsOff,
      finalPhaseIdle: afterFling.roamPhase === 'idle' && afterFling.roamTargetIndex === null,
      stableAfterSettle:
        afterFlingWait.angle === afterFling.angle &&
        afterFlingWait.focusIndex === afterFling.focusIndex &&
        afterFlingWait.events === afterFling.events &&
        afterFlingWait.transitioning === false &&
        afterFlingWait.roamPhase === 'idle',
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
    await waitForRoamSettle(page, beforeSustained.events + 1);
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
      draggingPhase: duringSustained.roamPhase === 'drag',
      focusParkedAfterRelease:
        afterSustained.focusOutlined === false && afterSustained.focusVisible === true,
      focusEvents: afterSustained.events - beforeSustained.events,
      finalPhaseIdle: afterSustained.roamPhase === 'idle',
    };

    // High-frequency coalesced moves are sampled for velocity but commit to
    // the scene only once on the next animation frame.
    const beforeCoalesced = await readState(page);
    await page.mouse.move(920, 420);
    await page.mouse.down();
    const coalescedPointerId = await page.evaluate(() => globalThis.window.__roamPointerId);
    await page.mouse.move(900, 420);
    await page.waitForTimeout(30);
    const beforeBatch = await readState(page);
    const coalescedBatch = await page.evaluate(
      ({ pointerId }) =>
        new Promise((resolve) => {
          const makeMove = (clientX, timeStamp) => {
            const event = new PointerEvent('pointermove', {
              bubbles: true,
              buttons: 1,
              clientX,
              clientY: 420,
              isPrimary: true,
              pointerId,
              pointerType: 'mouse',
            });
            Object.defineProperty(event, 'timeStamp', { value: timeStamp });
            return event;
          };
          const now = performance.now();
          const samples = [
            makeMove(880, now - 12),
            makeMove(800, now - 9),
            makeMove(720, now - 6),
            makeMove(640, now - 3),
          ];
          const parent = makeMove(560, now);
          Object.defineProperty(parent, 'getCoalescedEvents', {
            value: () => samples,
          });
          globalThis.window.dispatchEvent(parent);
          const wall = globalThis.window.__wallProbe;
          const immediate = {
            angle: wall?.angle ?? null,
            inputSamples: wall?.dragInputSamples ?? 0,
            batchFrames: wall?.dragBatchFrames ?? 0,
          };
          globalThis.window.requestAnimationFrame(() => {
            globalThis.window.requestAnimationFrame(() => {
              const committed = {
                angle: wall?.angle ?? null,
                inputSamples: wall?.dragInputSamples ?? 0,
                batchFrames: wall?.dragBatchFrames ?? 0,
              };
              globalThis.window.dispatchEvent(
                new PointerEvent('pointerup', {
                  bubbles: true,
                  button: 0,
                  buttons: 0,
                  clientX: 560,
                  clientY: 420,
                  isPrimary: true,
                  pointerId,
                  pointerType: 'mouse',
                }),
              );
              resolve({ immediate, committed });
            });
          });
        }),
      { pointerId: coalescedPointerId },
    );
    await page.mouse.up();
    await waitForRoamSettle(page, beforeCoalesced.events + 1);
    const afterCoalesced = await readState(page);
    result.coalescedBatching = {
      capturedSamples: coalescedBatch.committed.inputSamples - beforeBatch.dragInputSamples,
      committedFrames: coalescedBatch.committed.batchFrames - beforeBatch.dragBatchFrames,
      deferredUntilFrame:
        coalescedBatch.immediate.angle === beforeBatch.angle &&
        coalescedBatch.immediate.batchFrames === beforeBatch.dragBatchFrames &&
        coalescedBatch.committed.angle !== beforeBatch.angle,
      angleApplied: coalescedBatch.committed.angle !== beforeBatch.angle,
      focusParked:
        afterCoalesced.focusOutlined === false && afterCoalesced.focusVisible === true,
      focusEvents: afterCoalesced.events - beforeCoalesced.events,
      finalPhaseIdle: afterCoalesced.roamPhase === 'idle',
    };

    // Losing the window during a drag must finish the gesture and return to
    // the nearest card instead of leaving a half-finished roam behind.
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
    await waitForRoamSettle(page, beforeBlur.events + 1);
    const afterBlur = await readState(page);
    await page.mouse.up();
    await page.waitForTimeout(180);
    const afterBlurRelease = await readState(page);
    result.blurCancel = {
      changedDuringDrag: duringBlur.angle !== beforeBlur.angle,
      focusClearedDuringDrag:
        duringBlur.focusOutlined === false && duringBlur.transitioning === false,
      events: afterBlur.events - beforeBlur.events,
      focusParked:
        afterBlur.focusOutlined === false &&
        afterBlur.focusVisible === true &&
        afterBlur.transitioning === false,
      stableAfterRelease:
        afterBlurRelease.angle === afterBlur.angle &&
        afterBlurRelease.focusIndex === afterBlur.focusIndex &&
        afterBlurRelease.events === afterBlur.events &&
        afterBlurRelease.transitioning === false &&
        afterBlurRelease.roamPhase === 'idle',
    };

    // A second touch or pen must not finish the active primary drag or act as
    // its release point.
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
    await waitForRoamSettle(page, beforeForeignPointer.events + 1);
    const afterForeignSettle = await readState(page);
    result.foreignPointerCancel = {
      ignoredDuringDrag:
        afterForeignPointer.angle === duringForeignPointer.angle &&
        afterForeignPointer.focusOutlined === false &&
        afterForeignPointer.transitioning === false &&
        afterForeignPointer.roamPhase === 'drag' &&
        afterForeignPointer.events === duringForeignPointer.events,
      settledOnPrimaryRelease:
        afterForeignSettle.events === beforeForeignPointer.events + 1 &&
        afterForeignSettle.focusOutlined === false &&
        afterForeignSettle.focusVisible === true &&
        afterForeignSettle.transitioning === false &&
        afterForeignSettle.roamPhase === 'idle',
    };

    // Some pointers report their last travel only in pointerup. Apply that
    // delta before choosing the magnetic target so the final column is kept.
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
    await waitForRoamSettle(page, beforeFinalStep.events + 1);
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

    // A move below the five pixel threshold stays a click: the pressed wall
    // remains unfocused until release, then the clicked card enlarges once.
    const tapTarget = await findClickableLabel(page, -1, 0);
    if (tapTarget === null) throw new Error('no visible card label found for tap test');
    const beforeTap = await readState(page);
    await page.mouse.move(tapTarget.x + 3, tapTarget.y);
    await page.mouse.down();
    await page.mouse.move(tapTarget.x, tapTarget.y);
    const midTap = await readState(page);
    await page.evaluate(() => {
      const trace = { running: true, frames: [] };
      globalThis.window.__roamTapTrace = trace;
      const tick = (at) => {
        if (!trace.running) return;
        const wall = globalThis.window.__wallProbe;
        trace.frames.push({
          at,
          outlined: wall?.focusOutlined ?? false,
          transitioning: wall?.transitioning ?? false,
          progress: wall?.transitionProgress ?? 0,
        });
        globalThis.window.requestAnimationFrame(tick);
      };
      globalThis.window.requestAnimationFrame(tick);
    });
    await page.mouse.up();
    await waitForFocusSettle(page, beforeTap.events + 1);
    const afterTap = await readState(page);
    const tapTrace = await page.evaluate(() => {
      const trace = globalThis.window.__roamTapTrace;
      trace.running = false;
      return trace.frames;
    });
    const tapTransitionStart = tapTrace.find((frame) => frame.transitioning);
    const tapFirstOutline = tapTrace.find((frame) => frame.outlined);
    const outlineDelayMs =
      tapTransitionStart !== undefined && tapFirstOutline !== undefined
        ? Math.round(tapFirstOutline.at - tapTransitionStart.at)
        : null;
    const outlineProgress = tapFirstOutline?.progress ?? null;
    result.tap = {
      targetIndex: tapTarget.index,
      parkedIndex: beforeTap.focusIndex,
      events: afterTap.events - beforeTap.events,
      stayedUnfocusedDuringMove:
        midTap.focusOutlined === false && midTap.transitioning === false,
      focusIndex: afterTap.focusIndex,
      focusIndexMatchesTarget: afterTap.focusIndex === tapTarget.index,
      focusOutlined: afterTap.focusOutlined,
      outlineDelayMs,
      outlineProgress,
      fastOutline: outlineDelayMs !== null && outlineDelayMs <= 80,
      stayedIdle: midTap.roamPhase === 'idle' && afterTap.roamPhase === 'idle',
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
    await waitForFocusSettle(page, beforeClick.events + 1);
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
      roamIdle: clicked.roamPhase === 'idle' && afterClick.roamPhase === 'idle',
      stableAfterSettle:
        afterClickWait.angle === afterClick.angle &&
        afterClickWait.focusIndex === afterClick.focusIndex &&
        afterClickWait.events === afterClick.events &&
        !afterClickWait.transitioning,
    };
    await page.screenshot({ path: join(artifactsDir, 'wall-roam-click.png') });

    // Arrow keys belong to the focused control or an open dialog; only plain
    // wall navigation should change the album focus.
    const beforeKeyboard = await readState(page);
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.id = 'wall-roam-key-input';
      input.type = 'text';
      input.style.cssText = 'position:fixed;left:8px;top:8px;z-index:9999;width:40px';
      document.body.append(input);
      input.focus();
    });
    await page.keyboard.press('ArrowRight');
    const afterInputArrow = await readState(page);
    await page.evaluate(() => {
      document.querySelector('#wall-roam-key-input')?.remove();
      const slider = document.createElement('button');
      slider.id = 'wall-roam-key-slider';
      slider.type = 'button';
      slider.setAttribute('role', 'slider');
      slider.setAttribute('aria-label', '测试滑块');
      slider.style.cssText = 'position:fixed;left:8px;top:8px;z-index:9999;width:40px';
      document.body.append(slider);
      slider.focus();
    });
    await page.keyboard.press('ArrowRight');
    const afterSliderArrow = await readState(page);
    await page.evaluate(() => {
      document.querySelector('#wall-roam-key-slider')?.remove();
      const dialog = document.createElement('div');
      dialog.id = 'wall-roam-key-dialog';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', '测试对话框');
      dialog.tabIndex = -1;
      dialog.style.cssText =
        'position:fixed;left:8px;top:8px;z-index:9999;width:40px;height:40px';
      document.body.append(dialog);
      dialog.focus();
    });
    await page.keyboard.press('ArrowRight');
    const afterDialogArrow = await readState(page);
    await page.evaluate(() => {
      const dialog = document.querySelector('#wall-roam-key-dialog');
      if (dialog instanceof HTMLElement) dialog.hidden = true;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.keyboard.press('Shift+ArrowRight');
    const afterModifiedArrow = await readState(page);
    await page.keyboard.press('ArrowRight');
    const afterPlainArrow = await readState(page);
    await page.evaluate(() => document.querySelector('#wall-roam-key-dialog')?.remove());
    const expectedKeyboardIndex = Math.min(1999, (beforeKeyboard.focusIndex ?? 0) + 1);
    await waitForFocusSettle(page, beforeKeyboard.events + 1);
    const afterKeyboardSettle = await readState(page);
    result.keyboardOwnership = {
      inputOwnsArrow:
        afterInputArrow.focusIndex === beforeKeyboard.focusIndex &&
        afterInputArrow.angle === beforeKeyboard.angle &&
        afterInputArrow.events === beforeKeyboard.events,
      sliderOwnsArrow:
        afterSliderArrow.focusIndex === beforeKeyboard.focusIndex &&
        afterSliderArrow.angle === beforeKeyboard.angle &&
        afterSliderArrow.events === beforeKeyboard.events,
      dialogOwnsArrow:
        afterDialogArrow.focusIndex === beforeKeyboard.focusIndex &&
        afterDialogArrow.angle === beforeKeyboard.angle &&
        afterDialogArrow.events === beforeKeyboard.events,
      modifiedArrowIgnored:
        afterModifiedArrow.focusIndex === beforeKeyboard.focusIndex &&
        afterModifiedArrow.angle === beforeKeyboard.angle &&
        afterModifiedArrow.events === beforeKeyboard.events,
      plainArrowNavigated:
        afterPlainArrow.focusIndex === expectedKeyboardIndex &&
        afterPlainArrow.events === beforeKeyboard.events + 1,
      focusEvents: afterKeyboardSettle.events - beforeKeyboard.events,
      settled:
        afterKeyboardSettle.focusIndex === expectedKeyboardIndex &&
        afterKeyboardSettle.focusOutlined &&
        afterKeyboardSettle.focusVisible &&
        afterKeyboardSettle.transitioning === false,
    };

    // A plain arrow accepted by the wall replaces a held-but-not-dragged
    // pointer so releasing it cannot pick a card after the keyboard turn.
    const beforePendingKey = await readState(page);
    await page.mouse.move(640, 400);
    await page.mouse.down();
    const heldBeforeKey = await readState(page);
    await page.keyboard.press('ArrowRight');
    const keyDuringHeldPress = await readState(page);
    await waitForFocusSettle(page, beforePendingKey.events + 1);
    const settledHeldKey = await readState(page);
    await page.mouse.up();
    await page.waitForTimeout(100);
    const afterPendingKeyRelease = await readState(page);
    result.pendingClickCanceledByKey = {
      heldBeforeKey:
        heldBeforeKey.roamPhase === 'idle' && heldBeforeKey.transitioning === false,
      keyStarted:
        keyDuringHeldPress.focusIndex === beforePendingKey.focusIndex + 1 &&
        keyDuringHeldPress.transitioning === true,
      keyEvents: settledHeldKey.events - beforePendingKey.events,
      keySettled:
        settledHeldKey.transitioning === false &&
        settledHeldKey.focusOutlined &&
        settledHeldKey.focusVisible,
      releaseAddedNoEvent: afterPendingKeyRelease.events === settledHeldKey.events,
      releaseKeptFocus:
        afterPendingKeyRelease.focusIndex === settledHeldKey.focusIndex &&
        afterPendingKeyRelease.angle === settledHeldKey.angle,
    };

    // Playback synchronization and other external focus updates own the wall.
    // A pointer held below the drag threshold must not pick an old column when
    // it is released after the wall has moved to the external target.
    const beforePendingFocus = await readState(page);
    const pendingFocusTarget = await findClickableLabel(page, beforePendingFocus.focusIndex, 1);
    if (pendingFocusTarget === null) throw new Error('no visible card for external focus check');
    let externalFocusIndex = -1;
    for (let columnOffset = 1; columnOffset <= 400; columnOffset += 1) {
      const candidate =
        ((Math.floor((beforePendingFocus.focusIndex ?? 0) / 5) + columnOffset) % 400) * 5 + 2;
      if (candidate !== beforePendingFocus.focusIndex && candidate !== pendingFocusTarget.index) {
        externalFocusIndex = candidate;
        break;
      }
    }
    if (externalFocusIndex < 0) throw new Error('no external focus target available');
    await page.mouse.move(pendingFocusTarget.x, pendingFocusTarget.y);
    await page.mouse.down();
    const heldBeforeFocus = await readState(page);
    await page.evaluate(
      (index) => globalThis.window.__wallProbe?.setFocus(index),
      externalFocusIndex,
    );
    const focusDuringHeldPress = await readState(page);
    await page.mouse.up();
    await waitForFocusSettle(page, beforePendingFocus.events + 1);
    const settledHeldFocus = await readState(page);
    await page.waitForTimeout(100);
    const afterPendingFocusRelease = await readState(page);
    result.pendingClickCanceledByFocus = {
      targetIndex: pendingFocusTarget.index,
      externalIndex: externalFocusIndex,
      heldBeforeFocus:
        heldBeforeFocus.roamPhase === 'idle' &&
        heldBeforeFocus.transitioning === false &&
        heldBeforeFocus.focusIndex === beforePendingFocus.focusIndex,
      focusStarted:
        focusDuringHeldPress.focusIndex === externalFocusIndex &&
        focusDuringHeldPress.transitioning === true,
      focusEvents: settledHeldFocus.events - beforePendingFocus.events,
      focusSettled:
        settledHeldFocus.focusIndex === externalFocusIndex &&
        settledHeldFocus.transitioning === false &&
        settledHeldFocus.focusOutlined &&
        settledHeldFocus.focusVisible,
      releaseAddedNoEvent: afterPendingFocusRelease.events === settledHeldFocus.events,
      releaseKeptFocus:
        afterPendingFocusRelease.focusIndex === externalFocusIndex &&
        afterPendingFocusRelease.angle === settledHeldFocus.angle &&
        afterPendingFocusRelease.transitioning === false,
    };

    const beforeArrowInterrupt = await readState(page);
    await page.mouse.move(960, 400);
    await page.mouse.down();
    for (let step = 1; step <= 6; step += 1) {
      await page.mouse.move(960 - step * 90, 400);
      await page.waitForTimeout(12);
    }
    await page.mouse.up();
    await page.waitForFunction(
      (failedIndex) => {
        const wall = globalThis.window.__wallProbe;
        return (
          wall?.roamPhase === 'settling' &&
          wall.roamTargetIndex !== null &&
          wall.focusIndex === failedIndex &&
          Math.floor(wall.roamTargetIndex / 5) !== Math.floor(failedIndex / 5)
        );
      },
      beforeArrowInterrupt.focusIndex,
      { timeout: 1500, polling: 5 },
    );
    const settlingBeforeArrow = await readState(page);
    await page.keyboard.press('ArrowRight');
    const arrowDuringSettle = await readState(page);
    await waitForFocusSettle(page, settlingBeforeArrow.events + 1);
    const settledAfterArrow = await readState(page);
    result.keyboardInterruptsSettle = {
      parkedIndex: settlingBeforeArrow.focusIndex,
      targetIndex: settlingBeforeArrow.roamTargetIndex,
      releasedFrom: settlingBeforeArrow.angle,
      started:
        arrowDuringSettle.transitioning &&
        arrowDuringSettle.focusIndex !== settlingBeforeArrow.focusIndex + 1,
      focusIndex: settledAfterArrow.focusIndex,
      angle: settledAfterArrow.angle,
      keptCurrentColumn:
        Math.floor(settledAfterArrow.focusIndex / 5) !==
        Math.floor(settlingBeforeArrow.focusIndex / 5),
      events: settledAfterArrow.events - settlingBeforeArrow.events,
      settled:
        settledAfterArrow.transitioning === false &&
        settledAfterArrow.focusOutlined &&
        settledAfterArrow.focusVisible,
    };

    // A click that starts on the canvas but stays below the drag threshold
    // must not raycast through an overlay that receives the pointerup.
    const beforeOverlayRelease = await readState(page);
    const overlayTarget = await findClickableLabel(page, beforeOverlayRelease.focusIndex, 1);
    if (overlayTarget === null) throw new Error('no visible card for overlay release check');
    await page.evaluate(({ x, y }) => {
      const overlay = document.createElement('div');
      overlay.id = 'wall-roam-release-overlay';
      overlay.style.cssText =
        `position:fixed;left:${x - 2}px;top:${y - 12}px;width:24px;height:24px;z-index:9999;background:rgb(0 0 0 / 0.01)`;
      document.body.append(overlay);
    }, overlayTarget);
    await page.mouse.move(overlayTarget.x - 4, overlayTarget.y);
    await page.mouse.down();
    await page.mouse.move(overlayTarget.x, overlayTarget.y);
    const overlayReleaseTarget = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.id ?? null,
      overlayTarget,
    );
    await page.mouse.up();
    await page.waitForTimeout(60);
    const afterOverlayRelease = await readState(page);
    result.overlayReleaseIgnored = {
      targetIndex: overlayTarget.index,
      releaseHitOverlay: overlayReleaseTarget === 'wall-roam-release-overlay',
      stayedBelowDragThreshold: afterOverlayRelease.roamPhase === 'idle',
      releaseAddedNoEvent: afterOverlayRelease.events === beforeOverlayRelease.events,
      focusUnchanged:
        afterOverlayRelease.focusIndex === beforeOverlayRelease.focusIndex &&
        afterOverlayRelease.angle === beforeOverlayRelease.angle &&
        afterOverlayRelease.transitioning === false,
    };

    const beforeCapturedRelease = await readState(page);
    await page.mouse.move(overlayTarget.x - 4, overlayTarget.y);
    await page.mouse.down();
    await page.mouse.move(overlayTarget.x, overlayTarget.y);
    await page.evaluate(
      ({ x, y }) => {
        const pointerId = globalThis.window.__roamPointerId;
        const canvas = document.querySelector('.wall-host canvas');
        if (!(canvas instanceof HTMLCanvasElement)) throw new Error('wall canvas missing');
        canvas.dispatchEvent(
          new PointerEvent('pointerup', {
            bubbles: true,
            cancelable: true,
            button: 0,
            buttons: 0,
            clientX: x,
            clientY: y,
            isPrimary: true,
            pointerId,
            pointerType: 'touch',
          }),
        );
      },
      overlayTarget,
    );
    await page.waitForTimeout(60);
    const afterCapturedRelease = await readState(page);
    await page.mouse.up();
    await page.evaluate(() => document.querySelector('#wall-roam-release-overlay')?.remove());
    result.capturedPointerReleaseIgnored = {
      releaseHitOverlay: overlayReleaseTarget === 'wall-roam-release-overlay',
      releaseAddedNoEvent: afterCapturedRelease.events === beforeCapturedRelease.events,
      focusUnchanged:
        afterCapturedRelease.focusIndex === beforeCapturedRelease.focusIndex &&
        afterCapturedRelease.angle === beforeCapturedRelease.angle &&
        afterCapturedRelease.transitioning === false,
    };

    // Grabbing a wall while a spring is settling freezes it, clears the preview, and resumes cleanly.
    const beforeInterrupt = await readState(page);
    await page.mouse.move(900, 400);
    await page.mouse.down();
    for (let step = 1; step <= 3; step += 1) {
      await page.mouse.move(900 - step * 90, 400);
      await page.waitForTimeout(16);
    }
    await page.mouse.up();
    await page.waitForTimeout(60);
    const settlingBeforeGrab = await readState(page);
    await page.mouse.move(640, 400);
    await page.mouse.down();
    const grabbed = await readState(page);
    await page.waitForTimeout(100);
    const held = await readState(page);
    for (let step = 1; step <= 3; step += 1) {
      await page.mouse.move(640 - step * 40, 400);
      await page.waitForTimeout(12);
    }
    await page.mouse.up();
    await waitForRoamSettle(page, beforeInterrupt.events + 1);
    const afterInterrupt = await readState(page);
    result.interrupt = {
      wasSettling: settlingBeforeGrab.roamPhase === 'settling',
      grabbedPhase: grabbed.roamPhase === 'drag',
      previewCleared: grabbed.focusOutlined === false,
      frozenWhileHeld:
        held.angle === grabbed.angle &&
        held.roamPhase === 'drag' &&
        held.transitioning === false,
      eventsWhileHeld: held.events - beforeInterrupt.events,
      focusEvents: afterInterrupt.events - beforeInterrupt.events,
      focusParked:
        afterInterrupt.focusOutlined === false && afterInterrupt.focusVisible === true,
      finalPhaseIdle: afterInterrupt.roamPhase === 'idle',
    };

    // Horizontal wheel / trackpad scroll and plain vertical wheel both turn the wall with inertia.
    const beforeWheelX = await readState(page);
    await page.mouse.move(640, 400);
    await page.mouse.wheel(800, 0);
    const immediateWheelX = await readState(page);
    await waitForRoamSettle(page, beforeWheelX.events + 1);
    const afterWheelX = await readState(page);
    result.wheelHorizontal = {
      beforeAngle: beforeWheelX.angle,
      immediateAngle: immediateWheelX.angle,
      finalAngle: afterWheelX.angle,
      turned: afterWheelX.angle > beforeWheelX.angle,
      inertiaAfterWheel: afterWheelX.angle > immediateWheelX.angle,
      focusEvents: afterWheelX.events - beforeWheelX.events,
      focusParked:
        afterWheelX.focusOutlined === false && afterWheelX.focusVisible === true,
      magneticSettling: immediateWheelX.roamPhase === 'settling',
      finalPhaseIdle: afterWheelX.roamPhase === 'idle',
    };

    const beforeWheelY = await readState(page);
    await page.mouse.wheel(0, 800);
    const immediateWheelY = await readState(page);
    await waitForRoamSettle(page, beforeWheelY.events + 1);
    const afterWheelY = await readState(page);
    result.wheelVertical = {
      beforeAngle: beforeWheelY.angle,
      immediateAngle: immediateWheelY.angle,
      finalAngle: afterWheelY.angle,
      turned: afterWheelY.angle > beforeWheelY.angle,
      inertiaAfterWheel: afterWheelY.angle > immediateWheelY.angle,
      focusEvents: afterWheelY.events - beforeWheelY.events,
      focusParked:
        afterWheelY.focusOutlined === false && afterWheelY.focusVisible === true,
      magneticSettling: immediateWheelY.roamPhase === 'settling',
      finalPhaseIdle: afterWheelY.roamPhase === 'idle',
    };

    // WHEEL input during a held but not-yet-dragged pointer replaces the
    // pending click instead of letting its later pointerup pick the settled card.
    const beforePendingClick = await readState(page);
    await page.mouse.move(640, 400);
    await page.mouse.down();
    const heldBeforeWheel = await readState(page);
    await page.mouse.wheel(360, 0);
    const wheelDuringHeldPress = await readState(page);
    await waitForRoamSettle(page, beforePendingClick.events + 1);
    const settledHeldWheel = await readState(page);
    await page.mouse.up();
    await page.waitForTimeout(100);
    const afterPendingClickRelease = await readState(page);
    result.pendingClickCanceledByWheel = {
      heldBeforeWheel:
        heldBeforeWheel.roamPhase === 'idle' && heldBeforeWheel.transitioning === false,
      wheelStarted: wheelDuringHeldPress.roamPhase === 'settling',
      wheelEvents: settledHeldWheel.events - beforePendingClick.events,
      wheelSettled:
        settledHeldWheel.roamPhase === 'idle' &&
        settledHeldWheel.focusOutlined === false &&
        settledHeldWheel.focusVisible === true,
      releaseAddedNoEvent: afterPendingClickRelease.events === settledHeldWheel.events,
      releaseKeptFocus:
        afterPendingClickRelease.focusIndex === settledHeldWheel.focusIndex &&
        afterPendingClickRelease.angle === settledHeldWheel.angle &&
        afterPendingClickRelease.roamPhase === 'idle',
    };
    await page.screenshot({ path: join(artifactsDir, 'wall-roam.png') });
    result.evidenceExists =
      existsSync(join(artifactsDir, 'wall-roam.png')) &&
      existsSync(join(artifactsDir, 'wall-roam-drag.png')) &&
      existsSync(join(artifactsDir, 'wall-roam-click.png'));

    // A preference change during an existing focus transition completes the
    // target immediately instead of waiting for another mount.
    const beforeDynamicReducedMotion = await readState(page);
    const dynamicTarget =
      (beforeDynamicReducedMotion.focusIndex ?? 0) < 1999
        ? (beforeDynamicReducedMotion.focusIndex ?? 0) + 1
        : (beforeDynamicReducedMotion.focusIndex ?? 1) - 1;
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

    // The same live preference change must stop an in-flight magnetic settle
    // and land its nearest column without waiting for the spring to finish.
    const beforeDynamicMagnetic = await readState(page);
    await page.mouse.move(900, 400);
    await page.mouse.down();
    for (let step = 1; step <= 4; step += 1) {
      await page.mouse.move(900 - step * 100, 400);
      await page.waitForTimeout(16);
    }
    await page.mouse.move(500, 400);
    await page.waitForTimeout(12);
    await page.mouse.move(300, 400);
    await page.mouse.up();
    const dynamicMagneticRelease = await readState(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(
      (expectedEvents) => {
        const wall = globalThis.window.__wallProbe;
        const events = globalThis.window.__roamEvents?.length ?? 0;
        return (
          wall?.roamPhase === 'idle' &&
          wall.transitioning === false &&
          wall.focusOutlined === false &&
          wall.focusVisible === true &&
          events === expectedEvents
        );
      },
      beforeDynamicMagnetic.events + 1,
      { timeout: 1000, polling: 10 },
    );
    const afterDynamicMagnetic = await readState(page);
    result.dynamicMagneticReducedMotion = {
      wasSettling: dynamicMagneticRelease.roamPhase === 'settling',
      focusIndex: afterDynamicMagnetic.focusIndex,
      focusEvents: afterDynamicMagnetic.events - beforeDynamicMagnetic.events,
      completedImmediately:
        afterDynamicMagnetic.roamPhase === 'idle' &&
        afterDynamicMagnetic.transitioning === false &&
        afterDynamicMagnetic.focusOutlined === false &&
        afterDynamicMagnetic.focusVisible === true,
    };
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // A wall with no tracks still turns, but must not animate a fill card as a
    // focus target when the pointer or wheel gesture ends.
    await page.evaluate(() => globalThis.window.__wallProbe?.setTracks([]));
    await page.waitForFunction(
      () => globalThis.window.__wallProbe?.trackCount === 0,
      null,
      { timeout: 3000, polling: 25 },
    );
    const beforeNoTrackDrag = await readState(page);
    await page.mouse.move(900, 400);
    await page.mouse.down();
    for (let step = 1; step <= 4; step += 1) {
      await page.mouse.move(900 - step * 80, 400);
      await page.waitForTimeout(12);
    }
    await page.mouse.up();
    const releasedNoTrackDrag = await readState(page);
    await page.waitForTimeout(120);
    const afterNoTrackDrag = await readState(page);
    result.noTrackSettle = {
      trackCount: afterNoTrackDrag.trackCount,
      phaseIdle: releasedNoTrackDrag.roamPhase === 'idle',
      noFillFocus:
        releasedNoTrackDrag.focusOutlined === false &&
        releasedNoTrackDrag.focusVisible === true &&
        releasedNoTrackDrag.roamTargetIndex === null,
      focusEvents: releasedNoTrackDrag.events - beforeNoTrackDrag.events,
      stable:
        afterNoTrackDrag.angle === releasedNoTrackDrag.angle &&
        afterNoTrackDrag.focusIndex === releasedNoTrackDrag.focusIndex &&
        afterNoTrackDrag.events === releasedNoTrackDrag.events &&
        afterNoTrackDrag.roamPhase === 'idle' &&
        afterNoTrackDrag.focusOutlined === false,
    };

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
      draggingPhase: duringReduced.roamPhase === 'drag',
      noInertia: afterReduced.angle === releasedReduced.angle,
      parkedImmediately:
        releasedReduced.focusOutlined === false &&
        releasedReduced.focusVisible === true &&
        releasedReduced.transitioning === false,
      focusEvents: afterReduced.events - beforeReduced.events,
      noSpring:
        releasedReduced.roamPhase === 'idle' && afterReduced.roamPhase === 'idle',
    };

    result.ok =
      result.fling.changedDuringDrag &&
      result.fling.focusClearedDuringDrag &&
      result.fling.focusUnchangedDuringDrag &&
      result.fling.eventsDuringDrag === 0 &&
      result.fling.inertiaAfterRelease &&
      result.fling.focusParkedAfterRelease &&
      result.fling.focusEventsAfterRelease === 1 &&
      result.fling.magneticSettling &&
      result.fling.noFocusDuringSettle &&
      result.fling.noTransitionDuringSpring &&
      result.fling.finalPhaseIdle &&
      result.fling.stableAfterSettle &&
      result.sustainedDrag.changedDuringDrag &&
      result.sustainedDrag.focusClearedDuringDrag &&
      result.sustainedDrag.draggingPhase &&
      result.sustainedDrag.focusParkedAfterRelease &&
      result.sustainedDrag.focusEvents === 1 &&
      result.sustainedDrag.finalPhaseIdle &&
      result.sustainedDrag.fps !== null &&
      result.sustainedDrag.fps >= FPS_LIMIT &&
      result.coalescedBatching.capturedSamples === 5 &&
      result.coalescedBatching.committedFrames === 1 &&
      result.coalescedBatching.deferredUntilFrame &&
      result.coalescedBatching.angleApplied &&
      result.coalescedBatching.focusParked &&
      result.coalescedBatching.focusEvents === 1 &&
      result.coalescedBatching.finalPhaseIdle &&
      result.blurCancel.changedDuringDrag &&
      result.blurCancel.focusClearedDuringDrag &&
      result.blurCancel.events === 1 &&
      result.blurCancel.focusParked &&
      result.blurCancel.stableAfterRelease &&
      result.foreignPointerCancel.ignoredDuringDrag &&
      result.foreignPointerCancel.settledOnPrimaryRelease &&
      result.finalReleaseStep.matched &&
      result.tap.events === 1 &&
      result.tap.stayedUnfocusedDuringMove &&
      result.tap.focusIndexMatchesTarget &&
      result.tap.focusOutlined &&
      result.tap.fastOutline &&
      result.tap.stayedIdle &&
      result.cardClick.focusIndex === result.cardClick.targetIndex &&
      result.cardClick.events === 1 &&
      result.cardClick.angleChanged &&
      result.cardClick.focusSettled &&
      result.cardClick.transitionRuns === 1 &&
      result.cardClick.continuousDirection &&
      result.cardClick.roamIdle &&
      result.cardClick.stableAfterSettle &&
      result.keyboardOwnership.inputOwnsArrow &&
      result.keyboardOwnership.sliderOwnsArrow &&
      result.keyboardOwnership.dialogOwnsArrow &&
      result.keyboardOwnership.modifiedArrowIgnored &&
      result.keyboardOwnership.plainArrowNavigated &&
      result.keyboardOwnership.focusEvents === 1 &&
      result.keyboardOwnership.settled &&
      result.pendingClickCanceledByKey.heldBeforeKey &&
      result.pendingClickCanceledByKey.keyStarted &&
      result.pendingClickCanceledByKey.keyEvents === 1 &&
      result.pendingClickCanceledByKey.keySettled &&
      result.pendingClickCanceledByKey.releaseAddedNoEvent &&
      result.pendingClickCanceledByKey.releaseKeptFocus &&
      result.pendingClickCanceledByFocus.heldBeforeFocus &&
      result.pendingClickCanceledByFocus.focusStarted &&
      result.pendingClickCanceledByFocus.focusEvents === 1 &&
      result.pendingClickCanceledByFocus.focusSettled &&
      result.pendingClickCanceledByFocus.releaseAddedNoEvent &&
      result.pendingClickCanceledByFocus.releaseKeptFocus &&
      result.keyboardInterruptsSettle.started &&
      result.keyboardInterruptsSettle.keptCurrentColumn &&
      result.keyboardInterruptsSettle.events === 1 &&
      result.keyboardInterruptsSettle.settled &&
      result.overlayReleaseIgnored.releaseHitOverlay &&
      result.overlayReleaseIgnored.stayedBelowDragThreshold &&
      result.overlayReleaseIgnored.releaseAddedNoEvent &&
      result.overlayReleaseIgnored.focusUnchanged &&
      result.capturedPointerReleaseIgnored.releaseHitOverlay &&
      result.capturedPointerReleaseIgnored.releaseAddedNoEvent &&
      result.capturedPointerReleaseIgnored.focusUnchanged &&
      result.interrupt.wasSettling &&
      result.interrupt.grabbedPhase &&
      result.interrupt.previewCleared &&
      result.interrupt.frozenWhileHeld &&
      result.interrupt.eventsWhileHeld === 0 &&
      result.interrupt.focusEvents === 1 &&
      result.interrupt.focusParked &&
      result.interrupt.finalPhaseIdle &&
      result.wheelHorizontal.turned &&
      result.wheelHorizontal.inertiaAfterWheel &&
      result.wheelHorizontal.focusEvents === 1 &&
      result.wheelHorizontal.focusParked &&
      result.wheelHorizontal.magneticSettling &&
      result.wheelHorizontal.finalPhaseIdle &&
      result.wheelVertical.turned &&
      result.wheelVertical.inertiaAfterWheel &&
      result.wheelVertical.focusEvents === 1 &&
      result.wheelVertical.focusParked &&
      result.wheelVertical.magneticSettling &&
      result.wheelVertical.finalPhaseIdle &&
      result.pendingClickCanceledByWheel.heldBeforeWheel &&
      result.pendingClickCanceledByWheel.wheelStarted &&
      result.pendingClickCanceledByWheel.wheelEvents === 1 &&
      result.pendingClickCanceledByWheel.wheelSettled &&
      result.pendingClickCanceledByWheel.releaseAddedNoEvent &&
      result.pendingClickCanceledByWheel.releaseKeptFocus &&
      result.dynamicReducedMotion.transitionCompleted &&
      result.dynamicMagneticReducedMotion.wasSettling &&
      result.dynamicMagneticReducedMotion.focusEvents === 1 &&
      result.dynamicMagneticReducedMotion.completedImmediately &&
      result.noTrackSettle.trackCount === 0 &&
      result.noTrackSettle.phaseIdle &&
      result.noTrackSettle.noFillFocus &&
      result.noTrackSettle.focusEvents === 1 &&
      result.noTrackSettle.stable &&
      result.reducedMotion.changedDuringDrag &&
      result.reducedMotion.draggingPhase &&
      result.reducedMotion.noInertia &&
      result.reducedMotion.parkedImmediately &&
      result.reducedMotion.focusEvents === 1 &&
      result.reducedMotion.noSpring &&
      result.consoleErrors.length === 0 &&
      result.evidenceExists;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.ok = false;
  } finally {
    if (browser !== undefined) await browser.close().catch(() => {});
    dev?.stop();
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
  process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(result.ok ? 0 : 1));
}

void run();
