export type FrameStats = {
  count: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  fps: number;
};

export type InputLatencyStats = {
  samples: number;
  p50Ms: number;
  p95Ms: number;
};

export type BootTiming = {
  moduleLoadMs: number;
  domContentLoadedMs: number;
  loadEventMs: number;
};

export type ProbeReport = {
  frames: FrameStats;
  inputLatency: InputLatencyStats;
  boot: BootTiming;
  collectedAt: number;
};

export type ProbeApi = {
  report(): ProbeReport;
  stop(): void;
};
