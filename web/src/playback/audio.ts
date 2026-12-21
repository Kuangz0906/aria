import { requestStream } from '../api/stream.ts';
import type { StreamFailureReason, StreamResult } from '../api/stream.ts';

export const PLAYBACK_STATE_EVENT = 'playback:state';

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'failed';

export interface PlaybackState {
  status: PlaybackStatus;
  trackId: string | null;
  message: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlaybackStatus(value: unknown): value is PlaybackStatus {
  return value === 'idle' || value === 'loading' || value === 'playing' || value === 'failed';
}

export function isPlaybackState(value: unknown): value is PlaybackState {
  if (!isRecord(value)) return false;
  const { status, trackId, message } = value;
  if (!isPlaybackStatus(status)) return false;
  if (trackId !== null && typeof trackId !== 'string') return false;
  if (message !== null && typeof message !== 'string') return false;
  return true;
}

export interface PlaybackAudioElement {
  src: string;
  currentTime: number;
  preload: string;
  play(): Promise<void>;
  pause(): void;
  removeAttribute(name: string): void;
  load(): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  remove(): void;
}

export interface PlaybackController {
  play(trackId: string): Promise<boolean>;
  stop(): void;
  state(): PlaybackState;
  dispose(): void;
}

export interface PlaybackControllerOptions {
  fetchStream?: (trackId: string) => Promise<StreamResult>;
  createAudio?: () => PlaybackAudioElement;
  dispatch?: (state: PlaybackState) => void;
}

const MESSAGE_UNPLAYABLE = '该歌曲不可播放';
const MESSAGE_UNAUTHORIZED = '请先绑定账号';
const MESSAGE_NETWORK = '网络异常，请检查连接';
const MESSAGE_OTHER = '取流失败，请稍后重试';
const MESSAGE_PLAY_FAILED = '播放失败';
const MESSAGE_MEDIA_ERROR = '无法播放该音频';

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

function createDefaultAudio(): PlaybackAudioElement {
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

const IDLE_STATE: PlaybackState = { status: 'idle', trackId: null, message: null };

export function createPlaybackController(options: PlaybackControllerOptions = {}): PlaybackController {
  const fetchStream = options.fetchStream ?? requestStream;
  const createAudio = options.createAudio ?? createDefaultAudio;
  const dispatch = options.dispatch ?? dispatchDefault;

  let audio: PlaybackAudioElement | null = null;
  let current: PlaybackState = { ...IDLE_STATE };
  let token = 0;
  let disposed = false;

  function setState(next: PlaybackState): void {
    current = next;
    dispatch({ ...next });
  }

  const onPlaying = (): void => {
    if (current.trackId === null || current.status !== 'loading') return;
    setState({ status: 'playing', trackId: current.trackId, message: null });
  };

  const onError = (): void => {
    if (current.trackId === null || current.status === 'idle' || current.status === 'failed') return;
    setState({ status: 'failed', trackId: current.trackId, message: MESSAGE_MEDIA_ERROR });
  };

  const onEnded = (): void => {
    if (current.status !== 'playing') return;
    setState({ ...IDLE_STATE });
  };

  function ensureAudio(): PlaybackAudioElement {
    if (audio !== null) return audio;
    const element = createAudio();
    element.addEventListener('playing', onPlaying);
    element.addEventListener('error', onError);
    element.addEventListener('ended', onEnded);
    audio = element;
    return element;
  }

  return {
    async play(trackId) {
      if (disposed) return false;
      const attempt = ++token;
      setState({ status: 'loading', trackId, message: null });
      const result = await fetchStream(trackId);
      if (attempt !== token || disposed) return false;
      if (!result.ok) {
        setState({ status: 'failed', trackId, message: failureMessage(result.reason) });
        return false;
      }
      const element = ensureAudio();
      element.pause();
      element.src = result.stream.url;
      element.currentTime = 0;
      try {
        await element.play();
      } catch {
        if (attempt !== token || disposed) return false;
        setState({ status: 'failed', trackId, message: MESSAGE_PLAY_FAILED });
        return false;
      }
      return attempt === token && !disposed;
    },
    stop() {
      if (disposed) return;
      token += 1;
      if (audio !== null) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      if (current.status !== 'idle' || current.trackId !== null || current.message !== null) {
        setState({ ...IDLE_STATE });
      }
    },
    state() {
      return { ...current };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      token += 1;
      if (audio !== null) {
        const element = audio;
        audio = null;
        element.pause();
        element.removeAttribute('src');
        element.removeEventListener('playing', onPlaying);
        element.removeEventListener('error', onError);
        element.removeEventListener('ended', onEnded);
        element.load();
        element.remove();
      }
      current = { ...IDLE_STATE };
    },
  };
}
