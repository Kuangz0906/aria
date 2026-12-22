import type { Quality, ResolvedQuality } from '../../../shared/src/domain.ts';
import { requestStream } from '../api/stream.ts';
import type { StreamFailureReason, StreamResult } from '../api/stream.ts';
import type { WallTrack } from '../wall/layout.ts';
import { cyclePlaybackMode, nextPlaybackIndex, previousPlaybackIndex } from './mode.ts';
import type { PlaybackMode } from './mode.ts';
import { EMPTY_QUEUE, createQueue, queueCurrent } from './queue.ts';
import type { PlaybackQueue } from './queue.ts';
import { createPlaybackUrlCache, streamRefreshAt } from './url-cache.ts';
import type { CachedPlaybackStream } from './url-cache.ts';

export const PLAYBACK_STATE_EVENT = 'playback:state';

export const QUALITY_LABELS: Record<Quality, string> = {
  auto: '自动',
  standard: '标准',
  high: '高品',
  lossless: '无损',
  hires: '臻品',
};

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
  setMode(mode: PlaybackMode): void;
  cycleMode(): PlaybackMode;
  mode(): PlaybackMode;
  setQuality(quality: Quality): void;
  quality(): Quality;
  stop(): void;
  state(): PlaybackState;
  dispose(): void;
}

export interface PlaybackControllerOptions {
  fetchStream?: (trackId: string, quality: Quality) => Promise<StreamResult>;
  createAudio?: () => PlayerAudioElement;
  dispatch?: (state: PlaybackState) => void;
  now?: () => number;
  random?: () => number;
}

type StreamFetchResult =
  | { ok: true; entry: CachedPlaybackStream }
  | { ok: false; reason: StreamFailureReason; message: string | null };

interface LoadOptions {
  positionMs?: number;
  paused?: boolean;
}

const MESSAGE_PLAY_FAILED = '播放失败';
const MESSAGE_UNPLAYABLE = '该歌曲不可播放';
const MESSAGE_UNAUTHORIZED = '请先绑定账号';
const MESSAGE_NETWORK = '网络异常，请检查连接';
const MESSAGE_OTHER = '取流失败，请稍后重试';
const PREFETCH_REMAINING_MS = 5_000;
const REFRESH_RETRY_MS = 250;
const QUALITY_ORDER: readonly ResolvedQuality[] = ['standard', 'high', 'lossless', 'hires'];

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

function failureMessage(reason: StreamFailureReason): string {
  switch (reason) {
    case 'unplayable':
      return MESSAGE_UNPLAYABLE;
    case 'unauthorized':
      return MESSAGE_UNAUTHORIZED;
    case 'network':
      return MESSAGE_NETWORK;
    case 'other':
      return MESSAGE_OTHER;
    default: {
      const exhaustive: never = reason;
      return exhaustive;
    }
  }
}

function qualityRank(quality: ResolvedQuality): number {
  return QUALITY_ORDER.indexOf(quality);
}

function downgradeNotice(requested: Quality, resolved: ResolvedQuality): string | null {
  if (requested === 'auto' || qualityRank(resolved) >= qualityRank(requested)) return null;
  return `当前音质不可用，已自动降级为${QUALITY_LABELS[resolved]}`;
}

function cacheKey(trackId: string, quality: Quality): string {
  return `${trackId}\u0000${quality}`;
}

export function createPlaybackController(options: PlaybackControllerOptions = {}): PlaybackController {
  const fetchStream = options.fetchStream ?? requestStream;
  const createAudio = options.createAudio ?? createDefaultAudio;
  const dispatch = options.dispatch ?? dispatchDefault;
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const urlCache = createPlaybackUrlCache({ now });
  const inflight = new Map<string, Promise<StreamFetchResult>>();

  let audio: PlayerAudioElement | null = null;
  let scope: readonly WallTrack[] = [];
  let queue: PlaybackQueue = EMPTY_QUEUE;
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
  let refreshAttempt = 0;
  let cacheEpoch = 0;
  let disposed = false;
  let playbackMode: PlaybackMode = 'list';
  let requestedQuality: Quality = 'auto';
  let downgradeNotifiedFor: Quality | null = null;
  let activeNotice: string | null = null;
  let plannedNextIndex = -1;
  let prefetchKey: string | null = null;
  let currentStream: CachedPlaybackStream | null = null;
  let refreshing = false;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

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

  function clearTimers(): void {
    if (refreshTimer !== null) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function planAutomaticNext(): void {
    plannedNextIndex =
      queue.tracks.length === 0
        ? -1
        : nextPlaybackIndex(queue.index, queue.tracks.length, playbackMode, 'ended', random);
  }

  function recordDowngrade(quality: Quality, resolved: ResolvedQuality, emitChange: boolean): void {
    const notice = downgradeNotice(quality, resolved);
    if (notice === null || downgradeNotifiedFor === quality) return;
    downgradeNotifiedFor = quality;
    activeNotice = notice;
    if (emitChange) setState({ message: notice });
  }

  function scheduleStreamRefresh(entry: CachedPlaybackStream): void {
    if (refreshTimer !== null) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    const currentTime = now();
    if (entry.stream.expiresAt <= currentTime || currentStream !== entry) return;
    const delay = Math.max(0, streamRefreshAt(entry.fetchedAt, entry.stream.expiresAt) - currentTime);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      void refreshCurrentStream('expiry');
    }, delay);
  }

  function syncTimeline(): void {
    if (audio === null) return;
    const positionMs = readPositionMs(audio);
    const durationMs = readDurationMs(audio);
    if (positionMs !== current.positionMs || durationMs !== current.durationMs) {
      setState({ positionMs, durationMs });
    }
    maybePrefetchNext();
  }

  const onMediaPlaying = (): void => {
    if (disposed || current.trackId === null) return;
    if (current.status !== 'paused' && current.status !== 'loading') return;
    const durationMs = audio === null ? current.durationMs : readDurationMs(audio);
    setState({
      status: 'playing',
      message: activeNotice ?? current.message,
      durationMs,
    });
    maybePrefetchNext();
  };

  const onMediaTimeline = (): void => {
    if (disposed) return;
    syncTimeline();
  };

  const onMediaSeeked = (): void => {
    if (disposed || audio === null) return;
    const positionMs = readPositionMs(audio);
    if (positionMs !== current.positionMs) setState({ positionMs });
    maybePrefetchNext();
  };

  const onMediaEnded = (): void => {
    if (disposed || current.trackId === null) return;
    if (queue.tracks.length === 0) {
      setState(idleSnapshot());
      return;
    }
    const index = plannedNextIndex >= 0 ? plannedNextIndex : queue.index;
    void load(queue, index);
  };

  const onMediaError = (): void => {
    if (disposed || current.trackId === null) return;
    if (current.status !== 'playing' && current.status !== 'paused') return;
    void refreshCurrentStream('media-error');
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
    element.addEventListener('error', onMediaError);
    audio = element;
    return element;
  }

  async function getStream(
    trackId: string,
    quality: Quality,
    force = false,
  ): Promise<StreamFetchResult> {
    if (!force) {
      const cached = urlCache.get(trackId, quality);
      if (cached !== null) return { ok: true, entry: cached };
    }
    const key = cacheKey(trackId, quality);
    const pending = inflight.get(key);
    if (pending !== undefined) return await pending;

    const epoch = cacheEpoch;
    const request = (async (): Promise<StreamFetchResult> => {
      try {
        const result = await fetchStream(trackId, quality);
        if (!result.ok) return result;
        const fetchedAt = now();
        if (epoch === cacheEpoch) urlCache.set(trackId, quality, result.stream, fetchedAt);
        return { ok: true, entry: { stream: { ...result.stream }, fetchedAt } };
      } catch {
        return { ok: false, reason: 'network', message: null };
      }
    })();
    inflight.set(key, request);
    try {
      return await request;
    } finally {
      if (inflight.get(key) === request) inflight.delete(key);
    }
  }

  function maybePrefetchNext(): void {
    if (disposed || current.status !== 'playing' || queue.tracks.length === 0) return;
    if (current.durationMs <= 0 || current.durationMs - current.positionMs > PREFETCH_REMAINING_MS) return;
    if (plannedNextIndex < 0) planAutomaticNext();
    const target = queue.tracks[plannedNextIndex];
    if (target === undefined) return;
    const key = `${loadRound}\u0000${target.id}\u0000${requestedQuality}`;
    if (prefetchKey === key) return;
    prefetchKey = key;
    void getStream(target.id, requestedQuality);
  }

  async function refreshCurrentStream(reason: 'expiry' | 'media-error'): Promise<void> {
    if (disposed || refreshing || audio === null || current.trackId === null || currentStream === null) return;
    const attempt = loadRound;
    const refreshToken = ++refreshAttempt;
    const trackId = current.trackId;
    const quality = requestedQuality;
    const resume = current.status === 'playing';
    const positionMs = readPositionMs(audio);
    refreshing = true;
    const result = await getStream(trackId, quality, true);
    if (disposed || attempt !== loadRound || refreshToken !== refreshAttempt) return;
    if (!result.ok) {
      refreshing = false;
      const remainingMs =
        currentStream === null ? 0 : Math.max(0, currentStream.stream.expiresAt - now());
      if (reason === 'expiry' && remainingMs > 0) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void refreshCurrentStream('expiry');
        }, Math.min(REFRESH_RETRY_MS, remainingMs));
        return;
      }
      setState({ status: 'failed', message: failureMessage(result.reason) });
      return;
    }

    currentStream = result.entry;
    recordDowngrade(quality, result.entry.stream.quality, true);
    audio.pause();
    audio.src = result.entry.stream.url;
    audio.currentTime = positionMs / 1000;
    scheduleStreamRefresh(result.entry);
    if (resume) {
      try {
        await audio.play();
      } catch {
        if (!disposed && attempt === loadRound && refreshToken === refreshAttempt) {
          setState({ status: 'failed', message: MESSAGE_PLAY_FAILED });
        }
      }
    }
    if (attempt === loadRound && refreshToken === refreshAttempt) refreshing = false;
  }

  async function load(
    nextQueue: PlaybackQueue,
    index: number,
    loadOptions: LoadOptions = {},
  ): Promise<boolean> {
    if (disposed) return false;
    const track = nextQueue.tracks[index];
    if (track === undefined) return false;
    const attempt = ++loadRound;
    refreshAttempt += 1;
    clearTimers();
    refreshing = false;
    queue = { tracks: nextQueue.tracks, index };
    plannedNextIndex = -1;
    prefetchKey = null;
    currentStream = null;
    activeNotice = null;
    const element = ensureAudio();
    const positionMs = clamp(loadOptions.positionMs ?? 0, 0, Math.max(0, current.durationMs));
    current = {
      ...current,
      status: 'loading',
      trackId: track.id,
      message: null,
      positionMs,
      durationMs: loadOptions.positionMs === undefined ? 0 : current.durationMs,
      queueIndex: index,
      queueLength: queue.tracks.length,
    };
    emit();
    planAutomaticNext();

    const result = await getStream(track.id, requestedQuality);
    if (disposed || attempt !== loadRound) return false;
    if (!result.ok) {
      setState({ status: 'failed', message: failureMessage(result.reason) });
      return false;
    }

    currentStream = result.entry;
    recordDowngrade(requestedQuality, result.entry.stream.quality, true);
    element.pause();
    element.src = result.entry.stream.url;
    if (positionMs > 0) element.currentTime = positionMs / 1000;
    scheduleStreamRefresh(result.entry);

    if (loadOptions.paused === true) {
      setState({ status: 'paused', positionMs: Math.round(positionMs), message: activeNotice });
      return true;
    }
    try {
      await element.play();
    } catch {
      if (disposed || attempt !== loadRound) return false;
      setState({ status: 'failed', message: MESSAGE_PLAY_FAILED });
      return false;
    }
    return attempt === loadRound && !disposed;
  }

  function replanAfterModeChange(): void {
    if (queue.tracks.length === 0) {
      plannedNextIndex = -1;
      return;
    }
    planAutomaticNext();
    prefetchKey = null;
    maybePrefetchNext();
  }

  return {
    setScope(nextScope) {
      if (disposed) return;
      scope = [...nextScope];
      const idleQueue = createQueue(scope, null);
      const idleLength = idleQueue.tracks.length;
      if (current.status === 'idle' || current.trackId === null) {
        queue = idleQueue;
        current = { ...idleSnapshot(), queueIndex: -1, queueLength: idleLength };
        emit();
        return;
      }
      const rebuilt = createQueue(scope, current.trackId);
      if (rebuilt.tracks.length === 0 || queueCurrent(rebuilt)?.id !== current.trackId) {
        loadRound += 1;
        refreshAttempt += 1;
        cacheEpoch += 1;
        clearTimers();
        inflight.clear();
        urlCache.clear();
        if (audio !== null) {
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
        }
        queue = idleQueue;
        currentStream = null;
        activeNotice = null;
        plannedNextIndex = -1;
        prefetchKey = null;
        refreshing = false;
        current = { ...idleSnapshot(), queueIndex: -1, queueLength: idleLength };
        emit();
        return;
      }
      queue = rebuilt;
      planAutomaticNext();
      prefetchKey = null;
      if (current.queueIndex !== 0 || current.queueLength !== rebuilt.tracks.length) {
        setState({ queueIndex: 0, queueLength: rebuilt.tracks.length });
      }
    },
    async play(trackId) {
      if (disposed) return false;
      const nextQueue = createQueue(scope, trackId);
      if (nextQueue.tracks.length === 0) return false;
      if (queueCurrent(nextQueue)?.id !== trackId) return false;
      return await load(nextQueue, 0);
    },
    async next() {
      if (disposed || queue.tracks.length === 0) return false;
      if (current.status === 'idle' || current.trackId === null) return await load(queue, 0);
      const index = nextPlaybackIndex(
        queue.index,
        queue.tracks.length,
        playbackMode,
        'manual',
        random,
      );
      return await load(queue, index);
    },
    async previous() {
      if (disposed || queue.tracks.length === 0) return false;
      if (current.status === 'idle' || current.trackId === null) return await load(queue, 0);
      return await load(queue, previousPlaybackIndex(queue.index, queue.tracks.length));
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
            setState({ status: 'failed', message: MESSAGE_PLAY_FAILED });
          }
          return;
        }
        case 'loading':
          return;
        case 'idle': {
          if (queue.tracks.length === 0) return;
          const index = queue.index >= 0 ? queue.index : 0;
          await load(queue, index);
          return;
        }
        case 'failed': {
          if (current.trackId === null || queue.tracks.length === 0) return;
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
      maybePrefetchNext();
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
    setMode(mode) {
      if (disposed || playbackMode === mode) return;
      playbackMode = mode;
      replanAfterModeChange();
    },
    cycleMode() {
      if (disposed) return playbackMode;
      playbackMode = cyclePlaybackMode(playbackMode);
      replanAfterModeChange();
      return playbackMode;
    },
    mode() {
      return playbackMode;
    },
    setQuality(quality) {
      if (disposed) return;
      requestedQuality = quality;
      downgradeNotifiedFor = null;
      activeNotice = null;
      prefetchKey = null;
      if (current.trackId === null || queue.tracks.length === 0) return;
      const keepPaused = current.status === 'paused';
      const positionMs = current.positionMs;
      void load(queue, queue.index, { positionMs, paused: keepPaused });
    },
    quality() {
      return requestedQuality;
    },
    stop() {
      if (disposed) return;
      loadRound += 1;
      refreshAttempt += 1;
      cacheEpoch += 1;
      clearTimers();
      inflight.clear();
      urlCache.clear();
      if (audio !== null) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      queue = EMPTY_QUEUE;
      currentStream = null;
      activeNotice = null;
      plannedNextIndex = -1;
      prefetchKey = null;
      refreshing = false;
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
      refreshAttempt += 1;
      cacheEpoch += 1;
      clearTimers();
      inflight.clear();
      urlCache.clear();
      if (audio !== null) {
        const element = audio;
        element.removeEventListener('playing', onMediaPlaying);
        element.removeEventListener('timeupdate', onMediaTimeline);
        element.removeEventListener('durationchange', onMediaTimeline);
        element.removeEventListener('loadedmetadata', onMediaTimeline);
        element.removeEventListener('seeked', onMediaSeeked);
        element.removeEventListener('ended', onMediaEnded);
        element.removeEventListener('error', onMediaError);
        element.pause();
        element.removeAttribute('src');
        element.load();
        element.remove();
      }
      audio = null;
      queue = EMPTY_QUEUE;
      currentStream = null;
      activeNotice = null;
      current = idleSnapshot();
    },
  };
}
