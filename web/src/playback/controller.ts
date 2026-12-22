import type { StreamResult } from '../api/stream.ts';
import type { WallTrack } from '../wall/layout.ts';
import { createPlaybackController as createTransportController } from './audio.ts';
import type { PlaybackAudioElement } from './audio.ts';
import {
  INITIAL_FAILURE_STATE,
  recordFailure,
  recordSuccess,
  resetFailures,
} from './failure.ts';
import type { FailureState } from './failure.ts';
import { EMPTY_QUEUE, createQueue, queueCurrent, queueMove } from './queue.ts';
import type { PlaybackQueue } from './queue.ts';

export const PLAYBACK_STATE_EVENT = 'playback:state';

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'failed';

export interface PlaybackState {
  status: PlaybackStatus;
  trackId: string | null;
  message: string | null;
  positionMs: number;
  durationMs: number;
  volume: number;
  muted: boolean;
  queueIndex: number;
  queueLength: number;
}

export interface PlayerAudioElement {
  src: string;
  currentTime: number;
  preload: string;
  hidden: boolean | string;
  paused: boolean;
  duration: number;
  volume: number;
  muted: boolean;
  dataset: Record<string, string | undefined>;
  play(): Promise<void>;
  pause(): void;
  removeAttribute(name: string): void;
  load(): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  remove(): void;
}

export interface PlaybackController {
  setScope(scope: readonly WallTrack[]): void;
  play(trackId: string): Promise<boolean>;
  next(): Promise<boolean>;
  previous(): Promise<boolean>;
  toggle(): Promise<void>;
  seek(ms: number): void;
  setVolume(volume: number): void;
  toggleMute(): void;
  stop(): void;
  state(): PlaybackState;
  dispose(): void;
}

export type PlaybackNoticeKind = 'skip' | 'limit' | 'failure';

export interface PlaybackNotice {
  kind: PlaybackNoticeKind;
  message: string;
}

export interface PlaybackControllerOptions {
  fetchStream?: (trackId: string) => Promise<StreamResult>;
  createAudio?: () => PlayerAudioElement;
  dispatch?: (state: PlaybackState) => void;
  notify?: (notice: PlaybackNotice) => void;
}

const MESSAGE_PLAY_FAILED = '播放失败';
const MESSAGE_UNPLAYABLE = '该歌曲不可播放';
const MESSAGE_FAILURE_LIMIT = '连续 5 首无法播放，请检查账号或网络';
const MESSAGE_FAILURE_LIMIT_NOTICE = '连续 5 首无法播放，已暂停，请检查账号或网络';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlaybackStatus(value: unknown): value is PlaybackStatus {
  return (
    value === 'idle' ||
    value === 'loading' ||
    value === 'playing' ||
    value === 'paused' ||
    value === 'failed'
  );
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isPlaybackState(value: unknown): value is PlaybackState {
  if (!isRecord(value)) return false;
  const {
    status,
    trackId,
    message,
    positionMs,
    durationMs,
    volume,
    muted,
    queueIndex,
    queueLength,
  } = value;
  if (!isPlaybackStatus(status)) return false;
  if (trackId !== null && typeof trackId !== 'string') return false;
  if (message !== null && typeof message !== 'string') return false;
  if (!isFiniteNumber(positionMs) || positionMs < 0) return false;
  if (!isFiniteNumber(durationMs) || durationMs < 0) return false;
  if (!isFiniteNumber(volume) || volume < 0 || volume > 1) return false;
  if (typeof muted !== 'boolean') return false;
  if (typeof queueIndex !== 'number' || !Number.isInteger(queueIndex)) return false;
  if (typeof queueLength !== 'number' || !Number.isInteger(queueLength) || queueLength < 0) return false;
  return true;
}

function createDefaultAudio(): PlayerAudioElement {
  const audio = document.createElement('audio');
  audio.dataset.mfrAudio = '';
  audio.preload = 'auto';
  audio.hidden = true;
  document.body.appendChild(audio);
  return audio;
}

function dispatchDefault(state: PlaybackState): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<PlaybackState>(PLAYBACK_STATE_EVENT, { detail: { ...state } }));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readDurationMs(element: PlayerAudioElement): number {
  return Number.isFinite(element.duration) && element.duration >= 0
    ? Math.round(element.duration * 1000)
    : 0;
}

function readPositionMs(element: PlayerAudioElement): number {
  const time = element.currentTime;
  return Number.isFinite(time) && time >= 0 ? Math.round(time * 1000) : 0;
}

function nextPlayableAfter(
  scope: readonly WallTrack[],
  trackId: string,
): WallTrack | null {
  const start = scope.findIndex((track) => track.id === trackId);
  if (start < 0) return null;
  for (let offset = 1; offset < scope.length; offset += 1) {
    const candidate = scope[(start + offset) % scope.length];
    if (candidate?.playable === true) return candidate;
  }
  return null;
}

function skippedNotice(title: string): string {
  return `《${title}》无法播放，已跳到下一首`;
}

export function createPlaybackController(options: PlaybackControllerOptions = {}): PlaybackController {
  const createAudio = options.createAudio ?? createDefaultAudio;
  const dispatch = options.dispatch ?? dispatchDefault;
  const notify = options.notify ?? (() => undefined);

  let audio: PlayerAudioElement | null = null;
  let scope: readonly WallTrack[] = [];
  let queue: PlaybackQueue = EMPTY_QUEUE;
  let failures: FailureState = INITIAL_FAILURE_STATE;
  let handledFailureRound = -1;
  let current: PlaybackState = {
    status: 'idle',
    trackId: null,
    message: null,
    positionMs: 0,
    durationMs: 0,
    volume: 1,
    muted: false,
    queueIndex: -1,
    queueLength: 0,
  };
  let loadRound = 0;
  let disposed = false;

  function emit(): void {
    dispatch({ ...current });
  }

  function setState(patch: Partial<PlaybackState>): void {
    current = { ...current, ...patch };
    emit();
  }

  function idleSnapshot(): PlaybackState {
    return {
      status: 'idle',
      trackId: null,
      message: null,
      positionMs: 0,
      durationMs: 0,
      volume: current.volume,
      muted: current.muted,
      queueIndex: -1,
      queueLength: 0,
    };
  }

  function syncTimeline(): void {
    if (audio === null) return;
    const positionMs = readPositionMs(audio);
    const durationMs = readDurationMs(audio);
    if (positionMs !== current.positionMs || durationMs !== current.durationMs) {
      setState({ positionMs, durationMs });
    }
  }

  const onMediaPlaying = (): void => {
    if (disposed) return;
    if (current.status !== 'paused') return;
    const durationMs = audio === null ? current.durationMs : readDurationMs(audio);
    failures = recordSuccess();
    setState({ status: 'playing', message: null, durationMs });
  };

  const onMediaTimeline = (): void => {
    if (disposed) return;
    syncTimeline();
  };

  const onMediaSeeked = (): void => {
    if (disposed || audio === null) return;
    const positionMs = readPositionMs(audio);
    if (positionMs !== current.positionMs) setState({ positionMs });
  };

  const onMediaEnded = (): void => {
    if (disposed) return;
    if (current.trackId === null) return;
    if (queue.tracks.length === 0) {
      setState(idleSnapshot());
      return;
    }
    void move(1);
  };

  function ensureAudio(): PlayerAudioElement {
    if (audio !== null) return audio;
    const element = createAudio();
    element.volume = current.volume;
    element.muted = current.muted;
    element.addEventListener('playing', onMediaPlaying);
    element.addEventListener('timeupdate', onMediaTimeline);
    element.addEventListener('durationchange', onMediaTimeline);
    element.addEventListener('loadedmetadata', onMediaTimeline);
    element.addEventListener('seeked', onMediaSeeked);
    element.addEventListener('ended', onMediaEnded);
    audio = element;
    return element;
  }

  function handleAttemptFailure(message: string): void {
    if (disposed || current.trackId === null || handledFailureRound === loadRound) return;
    handledFailureRound = loadRound;
    const failedRound = loadRound;
    const failedTrackId = current.trackId;
    const failedQueue = queue;
    const failedTrack = queueCurrent(failedQueue);
    const decision = recordFailure(failures, failedQueue.tracks.length > 1);
    failures = decision.state;
    transport.stop();

    if (decision.action === 'stop') {
      const noticeMessage = decision.reason === 'limit' ? MESSAGE_FAILURE_LIMIT_NOTICE : message;
      setState({
        status: 'failed',
        message: decision.reason === 'limit' ? MESSAGE_FAILURE_LIMIT : message,
      });
      notify({
        kind: decision.reason === 'limit' ? 'limit' : 'failure',
        message: noticeMessage,
      });
      return;
    }

    setState({ status: 'failed', message });
    notify({
      kind: 'skip',
      message: skippedNotice(failedTrack?.title ?? failedTrackId),
    });
    queueMicrotask(() => {
      if (
        disposed ||
        loadRound !== failedRound ||
        handledFailureRound !== failedRound ||
        queue !== failedQueue ||
        current.status !== 'failed' ||
        current.trackId !== failedTrackId
      ) {
        return;
      }
      const moved = queueMove(failedQueue, 1);
      void load(moved, moved.index);
    });
  }

  const transport = createTransportController({
    fetchStream: options.fetchStream,
    createAudio: (): PlaybackAudioElement => ensureAudio(),
    dispatch: (state) => {
      if (disposed) return;
      if (state.status === 'playing') {
        if (current.status !== 'loading' && current.status !== 'failed') return;
        failures = recordSuccess();
        const durationMs = audio === null ? current.durationMs : readDurationMs(audio);
        const positionMs = audio === null ? 0 : readPositionMs(audio);
        setState({ status: 'playing', message: null, positionMs, durationMs });
        return;
      }
      if (state.status === 'failed') {
        if (current.trackId === null) return;
        handleAttemptFailure(state.message ?? MESSAGE_PLAY_FAILED);
      }
    },
  });

  async function load(nextQueue: PlaybackQueue, index: number): Promise<boolean> {
    if (disposed) return false;
    const track = nextQueue.tracks[index];
    if (track === undefined) return false;
    const attempt = ++loadRound;
    handledFailureRound = -1;
    queue = { tracks: nextQueue.tracks, index };
    ensureAudio();
    current = {
      ...current,
      status: 'loading',
      trackId: track.id,
      message: null,
      positionMs: 0,
      durationMs: 0,
      queueIndex: index,
      queueLength: queue.tracks.length,
    };
    emit();
    const played = await transport.play(track.id);
    if (disposed || attempt !== loadRound) return false;
    return played;
  }

  async function move(delta: number): Promise<boolean> {
    if (disposed) return false;
    const moved = queueMove(queue, delta);
    if (moved.tracks.length === 0) return false;
    return await load(moved, moved.index);
  }

  return {
    setScope(nextScope) {
      if (disposed) return;
      scope = [...nextScope];
      if (current.status === 'idle' || current.trackId === null) return;
      const rebuilt = createQueue(scope, current.trackId);
      if (rebuilt.tracks.length === 0) return;
      if (queueCurrent(rebuilt)?.id !== current.trackId) return;
      queue = rebuilt;
      if (current.queueIndex !== 0 || current.queueLength !== rebuilt.tracks.length) {
        setState({ queueIndex: 0, queueLength: rebuilt.tracks.length });
      }
    },
    async play(trackId) {
      if (disposed) return false;
      const requested = scope.find((track) => track.id === trackId);
      if (requested === undefined) return false;
      failures = resetFailures();
      handledFailureRound = -1;
      if (!requested.playable) {
        loadRound += 1;
        transport.stop();
        const next = nextPlayableAfter(scope, trackId);
        if (next === null) {
          queue = EMPTY_QUEUE;
          current = {
            ...idleSnapshot(),
            status: 'failed',
            trackId,
            message: MESSAGE_UNPLAYABLE,
          };
          emit();
          notify({ kind: 'failure', message: MESSAGE_UNPLAYABLE });
          return false;
        }
        failures = recordFailure(failures, true).state;
        notify({ kind: 'skip', message: skippedNotice(requested.title) });
        const nextQueue = createQueue(scope, next.id);
        return await load(nextQueue, nextQueue.index);
      }
      const nextQueue = createQueue(scope, trackId);
      if (nextQueue.tracks.length === 0) return false;
      if (queueCurrent(nextQueue)?.id !== trackId) return false;
      return await load(nextQueue, 0);
    },
    async next() {
      if (disposed) return false;
      failures = resetFailures();
      return await move(1);
    },
    async previous() {
      if (disposed) return false;
      failures = resetFailures();
      return await move(-1);
    },
    async toggle() {
      if (disposed) return;
      switch (current.status) {
        case 'playing': {
          ensureAudio().pause();
          setState({ status: 'paused' });
          return;
        }
        case 'paused': {
          const element = ensureAudio();
          try {
            await element.play();
          } catch {
            if (disposed || current.status !== 'paused') return;
            handleAttemptFailure(MESSAGE_PLAY_FAILED);
          }
          return;
        }
        case 'loading':
          return;
        case 'idle': {
          if (queue.tracks.length === 0) return;
          failures = resetFailures();
          const index = queue.index >= 0 ? queue.index : 0;
          await load(queue, index);
          return;
        }
        case 'failed': {
          if (current.trackId === null) return;
          if (queue.tracks.length === 0) return;
          failures = resetFailures();
          const at = queue.tracks.findIndex((track) => track.id === current.trackId);
          const index = at >= 0 ? at : queue.index >= 0 ? queue.index : 0;
          await load(queue, index);
          return;
        }
        default: {
          const exhaustive: never = current.status;
          return exhaustive;
        }
      }
    },
    seek(ms) {
      if (disposed || audio === null) return;
      if (current.trackId === null || current.durationMs <= 0) return;
      if (!Number.isFinite(ms)) return;
      const clamped = clamp(ms, 0, current.durationMs);
      audio.currentTime = clamped / 1000;
      setState({ positionMs: Math.round(clamped) });
    },
    setVolume(volume) {
      if (disposed || !Number.isFinite(volume)) return;
      const clamped = clamp(volume, 0, 1);
      if (audio !== null) audio.volume = clamped;
      setState({ volume: clamped });
    },
    toggleMute() {
      if (disposed) return;
      const muted = !current.muted;
      if (audio !== null) audio.muted = muted;
      setState({ muted });
    },
    stop() {
      if (disposed) return;
      loadRound += 1;
      handledFailureRound = -1;
      failures = resetFailures();
      transport.stop();
      queue = EMPTY_QUEUE;
      current = idleSnapshot();
      emit();
    },
    state() {
      return { ...current };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      loadRound += 1;
      handledFailureRound = -1;
      failures = resetFailures();
      if (audio !== null) {
        const element = audio;
        element.removeEventListener('playing', onMediaPlaying);
        element.removeEventListener('timeupdate', onMediaTimeline);
        element.removeEventListener('durationchange', onMediaTimeline);
        element.removeEventListener('loadedmetadata', onMediaTimeline);
        element.removeEventListener('seeked', onMediaSeeked);
        element.removeEventListener('ended', onMediaEnded);
      }
      transport.dispose();
      audio = null;
      queue = EMPTY_QUEUE;
      current = idleSnapshot();
    },
  };
}
