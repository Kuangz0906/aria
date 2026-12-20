import { summarizeFrames, summarizeInputLatency } from './stats.ts';
import type { BootTiming, ProbeApi, ProbeReport } from './types.ts';

const MAX_FRAME_SAMPLES = 300;
const MAX_INPUT_SAMPLES = 200;
const INPUT_EVENTS = ['pointermove', 'pointerdown', 'keydown'];

const moduleLoadMs = performance.now();

function readNavigationTiming(): PerformanceNavigationTiming | null {
  const [entry] = performance.getEntriesByType('navigation');
  return entry instanceof PerformanceNavigationTiming ? entry : null;
}

function readBootTiming(): BootTiming {
  const navigation = readNavigationTiming();
  return {
    moduleLoadMs,
    domContentLoadedMs: navigation?.domContentLoadedEventEnd ?? 0,
    loadEventMs: navigation?.loadEventEnd ?? 0,
  };
}

export function startProbe(): ProbeApi {
  const frameDurations: number[] = [];
  const inputSamples: number[] = [];
  let lastFrameTs: number | null = null;
  let frameHandle = 0;
  let stopped = false;

  const onFrame = (ts: number) => {
    if (stopped) return;
    if (lastFrameTs !== null) {
      frameDurations.push(ts - lastFrameTs);
      if (frameDurations.length > MAX_FRAME_SAMPLES) frameDurations.shift();
    }
    lastFrameTs = ts;
    frameHandle = requestAnimationFrame(onFrame);
  };

  const onInput = (event: Event) => {
    const inputTs = event.timeStamp;
    requestAnimationFrame((frameTs) => {
      if (stopped) return;
      const latencyMs = frameTs - inputTs;
      if (latencyMs < 0) return;
      inputSamples.push(latencyMs);
      if (inputSamples.length > MAX_INPUT_SAMPLES) inputSamples.shift();
    });
  };

  frameHandle = requestAnimationFrame(onFrame);
  for (const type of INPUT_EVENTS) {
    window.addEventListener(type, onInput, { passive: true });
  }

  return {
    report(): ProbeReport {
      return {
        frames: summarizeFrames(frameDurations),
        inputLatency: summarizeInputLatency(inputSamples),
        boot: readBootTiming(),
        collectedAt: Date.now(),
      };
    },
    stop() {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(frameHandle);
      for (const type of INPUT_EVENTS) {
        window.removeEventListener(type, onInput);
      }
    },
  };
}
