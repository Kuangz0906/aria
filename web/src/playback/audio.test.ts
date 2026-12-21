import { describe, expect, it } from 'vitest';
import type { StreamResult } from '../api/stream.ts';
import { createPlaybackController, isPlaybackState } from './audio.ts';
import type { PlaybackAudioElement, PlaybackState } from './audio.ts';

class FakeAudio implements PlaybackAudioElement {
  src = '';
  currentTime = 0;
  preload = '';
  paused = true;
  playCalls = 0;
  pauseCalls = 0;
  loadCalls = 0;
  removed = false;
  playError: Error | null = null;
  private listeners = new Map<string, Set<(event: Event) => void>>();

  async play(): Promise<void> {
    this.playCalls += 1;
    if (this.playError !== null) throw this.playError;
    this.paused = false;
  }

  pause(): void {
    this.pauseCalls += 1;
    this.paused = true;
  }

  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }

  load(): void {
    this.loadCalls += 1;
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    let set = this.listeners.get(type);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  remove(): void {
    this.removed = true;
  }

  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(new Event(type));
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

function streamOk(url = 'https://cdn.example.com/a.flac'): StreamResult {
  return { ok: true, stream: { url, expiresAt: 10_000, quality: 'high' } };
}

function setup(fetchStream: (trackId: string) => Promise<StreamResult>) {
  const audio = new FakeAudio();
  const states: PlaybackState[] = [];
  const controller = createPlaybackController({
    fetchStream,
    createAudio: () => audio,
    dispatch: (state) => states.push({ ...state }),
  });
  return { audio, states, controller };
}

describe('createPlaybackController', () => {
  it('loads the stream url into the audio element and reports playing on the media playing event', async () => {
    const { audio, states, controller } = setup(async () => streamOk());

    const played = await controller.play('qq:tr-1');

    expect(played).toBe(true);
    expect(audio.src).toBe('https://cdn.example.com/a.flac');
    expect(audio.playCalls).toBe(1);
    expect(audio.paused).toBe(false);
    expect(controller.state()).toEqual({ status: 'loading', trackId: 'qq:tr-1', message: null });

    audio.emit('playing');

    expect(controller.state()).toEqual({ status: 'playing', trackId: 'qq:tr-1', message: null });
    expect(states).toEqual([
      { status: 'loading', trackId: 'qq:tr-1', message: null },
      { status: 'playing', trackId: 'qq:tr-1', message: null },
    ]);
  });

  it('maps stream failures to localized messages without creating audio', async () => {
    const cases: { reason: 'unplayable' | 'unauthorized' | 'network' | 'other'; message: string }[] = [
      { reason: 'unplayable', message: '该歌曲不可播放' },
      { reason: 'unauthorized', message: '请先绑定账号' },
      { reason: 'network', message: '网络异常，请检查连接' },
      { reason: 'other', message: '取流失败，请稍后重试' },
    ];
    for (const item of cases) {
      let audioCreated = false;
      const states: PlaybackState[] = [];
      const controller = createPlaybackController({
        fetchStream: async () => ({ ok: false, reason: item.reason, message: 'server text' }),
        createAudio: () => {
          audioCreated = true;
          return new FakeAudio();
        },
        dispatch: (state) => states.push(state),
      });

      expect(await controller.play('qq:tr-1')).toBe(false);
      expect(audioCreated).toBe(false);
      expect(controller.state()).toEqual({ status: 'failed', trackId: 'qq:tr-1', message: item.message });
      expect(states).toEqual([
        { status: 'loading', trackId: 'qq:tr-1', message: null },
        { status: 'failed', trackId: 'qq:tr-1', message: item.message },
      ]);
    }
  });

  it('reports a failure when audio.play() rejects', async () => {
    const { audio, controller } = setup(async () => streamOk());
    audio.playError = new Error('NotAllowedError');

    expect(await controller.play('qq:tr-1')).toBe(false);
    expect(controller.state()).toEqual({ status: 'failed', trackId: 'qq:tr-1', message: '播放失败' });
  });

  it('drops stale stream results when a newer track is clicked', async () => {
    const pending: ((result: StreamResult) => void)[] = [];
    const { audio, controller } = setup((trackId) => {
      return new Promise<StreamResult>((resolve) => {
        pending.push((result) => {
          resolve(result);
          void trackId;
        });
      });
    });

    const first = controller.play('qq:first');
    const second = controller.play('qq:second');
    expect(pending).toHaveLength(2);
    pending[1]?.(streamOk('https://cdn.example.com/second.flac'));
    expect(await second).toBe(true);
    expect(audio.src).toBe('https://cdn.example.com/second.flac');

    pending[0]?.(streamOk('https://cdn.example.com/first.flac'));
    expect(await first).toBe(false);
    expect(audio.src).toBe('https://cdn.example.com/second.flac');
    expect(controller.state().trackId).toBe('qq:second');
  });

  it('handles media error and ended events', async () => {
    const { audio, controller } = setup(async () => streamOk());
    await controller.play('qq:tr-1');
    audio.emit('playing');

    audio.emit('error');
    expect(controller.state()).toEqual({ status: 'failed', trackId: 'qq:tr-1', message: '无法播放该音频' });

    await controller.play('qq:tr-1');
    audio.emit('playing');
    audio.emit('ended');
    expect(controller.state()).toEqual({ status: 'idle', trackId: null, message: null });
  });

  it('stops playback and clears the source', async () => {
    const { audio, states, controller } = setup(async () => streamOk());
    await controller.play('qq:tr-1');
    audio.emit('playing');
    states.length = 0;

    controller.stop();

    expect(audio.paused).toBe(true);
    expect(audio.src).toBe('');
    expect(audio.loadCalls).toBeGreaterThan(0);
    expect(controller.state()).toEqual({ status: 'idle', trackId: null, message: null });
    expect(states).toEqual([{ status: 'idle', trackId: null, message: null }]);
  });

  it('pauses the previous track before playing the next one', async () => {
    const { audio, controller } = setup(async (trackId) => streamOk(`https://cdn.example.com/${trackId}.flac`));

    await controller.play('qq:one');
    audio.emit('playing');
    await controller.play('qq:two');
    audio.emit('playing');

    expect(audio.pauseCalls).toBeGreaterThanOrEqual(2);
    expect(audio.src).toBe('https://cdn.example.com/qq:two.flac');
    expect(controller.state()).toEqual({ status: 'playing', trackId: 'qq:two', message: null });
  });

  it('disposes the audio element and removes its listeners', async () => {
    const { audio, controller } = setup(async () => streamOk());
    await controller.play('qq:tr-1');
    audio.emit('playing');

    controller.dispose();

    expect(audio.removed).toBe(true);
    expect(audio.listenerCount('playing')).toBe(0);
    expect(audio.listenerCount('error')).toBe(0);
    expect(audio.listenerCount('ended')).toBe(0);
    expect(await controller.play('qq:tr-2')).toBe(false);
    expect(controller.state()).toEqual({ status: 'idle', trackId: null, message: null });
  });
});

describe('isPlaybackState', () => {
  it('accepts well-formed playback states and rejects other values', () => {
    expect(isPlaybackState({ status: 'playing', trackId: 'qq:tr-1', message: null })).toBe(true);
    expect(isPlaybackState({ status: 'failed', trackId: null, message: '播放失败' })).toBe(true);
    expect(isPlaybackState({ status: 'idle', trackId: null, message: null })).toBe(true);
    expect(isPlaybackState(null)).toBe(false);
    expect(isPlaybackState('playing')).toBe(false);
    expect(isPlaybackState([])).toBe(false);
    expect(isPlaybackState({ status: 'paused', trackId: null, message: null })).toBe(false);
    expect(isPlaybackState({ status: 'playing', trackId: 3, message: null })).toBe(false);
    expect(isPlaybackState({ status: 'playing', trackId: null, message: 1 })).toBe(false);
    expect(isPlaybackState({ status: 'playing' })).toBe(false);
  });
});
