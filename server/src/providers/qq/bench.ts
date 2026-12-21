import { performance } from 'node:perf_hooks';
import { parseCredential } from '../types.ts';
import { createQqAdapter } from './adapter.ts';
import { loadRecordedFixture } from './fixtures.ts';
import { createRecordedTransport } from './transport.ts';

const ITERATIONS = 50;
const PLAYLIST_ID = 'qq:created:201:9001';
const TRACK_ID = 'qq:rec0001';
const RECORDED_CREDENTIAL = 'recorded-credential-1';

interface LatencySummary {
  p50Ms: number;
  p95Ms: number;
}

interface MethodsReport {
  profile: LatencySummary;
  playlists: LatencySummary;
  tracks: LatencySummary;
  stream: LatencySummary;
  lyrics: LatencySummary;
}

interface Baseline {
  playlists: number;
  tracks: number;
  stream: number;
  lyrics: number;
}

interface BenchReport {
  ok: boolean;
  iterations: number;
  methods: MethodsReport;
  baselinesMs: Baseline;
  withinBaseline: boolean;
}

const BASELINES_MS: Baseline = { playlists: 319, tracks: 900, stream: 243, lyrics: 401 };

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const low = sorted[lower];
  const high = sorted[upper];
  return low + (high - low) * (rank - lower);
}

function roundMs(value: number): number {
  return Math.round(value * 1000) / 1000;
}

async function measure(run: () => Promise<unknown>): Promise<LatencySummary> {
  await run();
  const samples: number[] = [];
  for (let index = 0; index < ITERATIONS; index += 1) {
    const startedAt = performance.now();
    await run();
    samples.push(performance.now() - startedAt);
  }
  const sorted = [...samples].sort((left, right) => left - right);
  return {
    p50Ms: roundMs(percentile(sorted, 50)),
    p95Ms: roundMs(percentile(sorted, 95)),
  };
}

function withinBaselines(methods: MethodsReport): boolean {
  return (
    methods.playlists.p95Ms <= BASELINES_MS.playlists * 2 &&
    methods.tracks.p95Ms <= BASELINES_MS.tracks * 2 &&
    methods.stream.p95Ms <= BASELINES_MS.stream * 2 &&
    methods.lyrics.p95Ms <= BASELINES_MS.lyrics * 2
  );
}

async function main(): Promise<void> {
  const adapter = createQqAdapter({
    transport: createRecordedTransport(loadRecordedFixture()),
    minIntervalMs: 0,
  });
  const credential = parseCredential(RECORDED_CREDENTIAL);
  const methods: MethodsReport = {
    profile: await measure(() => adapter.getProfile(credential)),
    playlists: await measure(() => adapter.listPlaylists(credential)),
    tracks: await measure(() => adapter.getPlaylistTracks(credential, PLAYLIST_ID)),
    stream: await measure(() => adapter.getStreamUrl(credential, TRACK_ID, 'auto')),
    lyrics: await measure(() => adapter.getLyrics(credential, TRACK_ID)),
  };
  const withinBaseline = withinBaselines(methods);
  const report: BenchReport = {
    ok: withinBaseline,
    iterations: ITERATIONS,
    methods,
    baselinesMs: BASELINES_MS,
    withinBaseline,
  };
  console.log(JSON.stringify(report));
  if (!withinBaseline) {
    process.exitCode = 1;
  }
}

await main();
