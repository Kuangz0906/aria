import { describe, expect, it, vi } from 'vitest';
import type { Quality } from '../../../shared/src/domain.ts';
import type { StreamResult } from '../api/stream.ts';
import type { WallTrack } from '../wall/layout.ts';
import { createPlaybackController, isPlaybackState } from './controller.ts';
import type {
  PlaybackControllerOptions,
  PlaybackState,
  PlayerAudioElement,
} from './controller.ts';

class FakeAudio implements PlayerAudioElement {
  src = '';
  currentTime = 0;
  preload = '';
  hidden = false;
  paused = true;
  duration = Number.NaN;
  volume = 1;
  muted = false;
  dataset: Record<string, string> = {};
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

function track(id: string, playable = true): WallTrack {
  return {
    id,
    title: `Title ${id}`,
    artist: `Artist ${id}`,
    platform: 'qq',
    coverUrl: '',
    playable,
    playlistIds: ['qq:pl-test'],
    playlistOrders: { 'qq:pl-test': 0 },
  };
}

function streamOk(url = 'https://cdn.example.com/a.flac'): StreamResult {
  return { ok: true, stream: { url, expiresAt: 10_000, quality: 'high' } };
}

const SCOPE: WallTrack[] = [track('a'), track('b', false), track('c'), track('d')];

function setup(
  fetchStream: (trackId: string, quality?: Quality) => Promise<StreamResult> = async (id) =>
    streamOk(`https://cdn.example.com/${id}.flac`),
  options: Pick<PlaybackControllerOptions, 'now' | 'random'> = {},
) {
  const audio = new FakeAudio();
  const states: PlaybackState[] = [];
  const controller = createPlaybackController({
    fetchStream,
    createAudio: () => audio,
    dispatch: (state) => states.push(state),
    ...options,
  });
  controller.setScope(SCOPE);
  states.length = 0;
  return { audio, states, controller };
}

async function startPlaying(controller: ReturnType<typeof setup>['controller'], audio: FakeAudio, id: string) {
  await controller.play(id);
  audio.duration = 120;
  audio.emit('durationchange');
  audio.emit('playing');
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('createPlaybackController', () => {
  it('builds a playable queue rotated at the clicked track and reports full state on play', async () => {
    const { audio, states, controller } = setup(async (id) => streamOk(`https://cdn.example.com/${id}.flac`));

    const played = await controller.play('c');

    expect(played).toBe(true);
    expect(audio.src).toBe('https://cdn.example.com/c.flac');
    expect(audio.playCalls).toBe(1);
    expect(audio.paused).toBe(false);
    expect(controller.state()).toEqual({
      status: 'loading',
      trackId: 'c',
      message: null,
      positionMs: 0,
      durationMs: 0,
      volume: 1,
      muted: false,
      queueIndex: 0,
      queueLength: 3,
    });
    expect(states[0]).toEqual(controller.state());

    audio.emit('playing');

    expect(controller.state()).toEqual({
      status: 'playing',
      trackId: 'c',
      message: null,
      positionMs: 0,
      durationMs: 0,
      volume: 1,
      muted: false,
      queueIndex: 0,
      queueLength: 3,
    });
  });

  it('rejects unplayable or out-of-scope tracks without changing state', async () => {
    const { controller, states, audio } = setup();

    expect(await controller.play('b')).toBe(false);
    expect(await controller.play('zzz')).toBe(false);
    expect(states).toEqual([]);
    expect(audio.playCalls).toBe(0);
    expect(controller.state().status).toBe('idle');
  });

  it('rebuilds and emits the playable queue length while idle', async () => {
    const audio = new FakeAudio();
    const states: PlaybackState[] = [];
    const controller = createPlaybackController({
      fetchStream: async (id) => streamOk(`https://cdn.example.com/${id}.flac`),
      createAudio: () => audio,
      dispatch: (state) => states.push(state),
    });

    controller.setScope(SCOPE);

    expect(controller.state()).toMatchObject({
      status: 'idle',
      trackId: null,
      queueIndex: -1,
      queueLength: 3,
    });
    expect(states.at(-1)?.queueLength).toBe(3);
    expect(await controller.next()).toBe(true);
    audio.emit('playing');
    expect(controller.state()).toMatchObject({
      status: 'playing',
      trackId: 'a',
      queueIndex: 0,
      queueLength: 3,
    });

    controller.stop();
    controller.setScope([track('x', false), track('y')]);
    expect(controller.state()).toMatchObject({
      status: 'idle',
      trackId: null,
      queueIndex: -1,
      queueLength: 1,
    });
  });

  it('maps stream failures through the underlying controller message', async () => {
    const { controller } = setup(async () => ({ ok: false, reason: 'unplayable', message: null }));

    expect(await controller.play('a')).toBe(false);
    expect(controller.state()).toMatchObject({
      status: 'failed',
      trackId: 'a',
      message: '该歌曲不可播放',
      queueIndex: 0,
      queueLength: 3,
    });
  });

  it('moves next and previous through the queue with wrap-around', async () => {
    const { controller, audio } = setup();
    await startPlaying(controller, audio, 'a');

    expect(await controller.next()).toBe(true);
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'c', queueIndex: 1 });

    expect(await controller.next()).toBe(true);
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'd', queueIndex: 2 });

    expect(await controller.next()).toBe(true);
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'a', queueIndex: 0 });

    expect(await controller.previous()).toBe(true);
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'd', queueIndex: 2 });
  });

  it('returns false from next and previous when the queue is empty', async () => {
    const audio = new FakeAudio();
    const controller = createPlaybackController({
      fetchStream: async () => streamOk(),
      createAudio: () => audio,
      dispatch: () => undefined,
    });

    expect(await controller.next()).toBe(false);
    expect(await controller.previous()).toBe(false);
  });

  it('pauses and resumes with toggle', async () => {
    const { controller, audio } = setup();
    await startPlaying(controller, audio, 'a');
    audio.currentTime = 12.5;
    audio.emit('timeupdate');

    await controller.toggle();

    expect(audio.paused).toBe(true);
    expect(controller.state()).toMatchObject({ status: 'paused', trackId: 'a', positionMs: 12500 });

    const callsBefore = audio.playCalls;
    await controller.toggle();
    expect(audio.playCalls).toBe(callsBefore + 1);
    expect(controller.state().status).toBe('paused');

    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'a', positionMs: 12500 });
  });

  it('reports failure when resuming rejects and retries the failed track from toggle', async () => {
    const { controller, audio } = setup();
    await startPlaying(controller, audio, 'a');
    await controller.toggle();
    audio.playError = new Error('NotAllowedError');

    await controller.toggle();
    expect(controller.state()).toMatchObject({ status: 'failed', message: '播放失败', trackId: 'a' });

    audio.playError = null;
    await controller.toggle();
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'a', message: null });
  });

  it('ignores toggle while loading', async () => {
    let resolveStream: ((result: StreamResult) => void) | undefined;
    const audio = new FakeAudio();
    const controller = createPlaybackController({
      fetchStream: () =>
        new Promise<StreamResult>((resolve) => {
          resolveStream = resolve;
        }),
      createAudio: () => audio,
      dispatch: () => undefined,
    });
    controller.setScope(SCOPE);

    const pending = controller.play('a');
    await controller.toggle();
    expect(controller.state().status).toBe('loading');
    expect(audio.pauseCalls).toBe(0);

    resolveStream?.(streamOk());
    expect(await pending).toBe(true);
  });

  it('advances automatically on ended and wraps from the last track to the first', async () => {
    const { controller, audio } = setup();
    await startPlaying(controller, audio, 'd');
    const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

    audio.emit('ended');
    await flush();
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'a', queueIndex: 1, queueLength: 3 });
    expect(audio.src).toBe('https://cdn.example.com/a.flac');

    audio.emit('ended');
    await flush();
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'c', queueIndex: 2 });
  });

  it('tracks duration, position and seek with clamping and seeked calibration', async () => {
    const { controller, audio, states } = setup();
    await startPlaying(controller, audio, 'a');
    expect(controller.state().durationMs).toBe(120_000);

    audio.currentTime = 12.34;
    audio.emit('timeupdate');
    expect(controller.state().positionMs).toBe(12_340);

    controller.seek(30_000);
    expect(audio.currentTime).toBe(30);
    expect(controller.state().positionMs).toBe(30_000);

    controller.seek(-5_000);
    expect(audio.currentTime).toBe(0);
    expect(controller.state().positionMs).toBe(0);

    controller.seek(999_999);
    expect(audio.currentTime).toBe(120);
    expect(controller.state().positionMs).toBe(120_000);

    audio.currentTime = 42.5;
    audio.emit('seeked');
    expect(controller.state().positionMs).toBe(42_500);

    const count = states.length;
    audio.currentTime = 42.5;
    audio.emit('timeupdate');
    expect(states.length).toBe(count);
  });

  it('ignores seek before a track has a duration', async () => {
    const { controller, audio } = setup();
    await controller.play('a');

    controller.seek(10_000);
    expect(audio.currentTime).toBe(0);
    expect(controller.state().positionMs).toBe(0);
  });

  it('clamps volume and toggles mute on the audio element', async () => {
    const { controller, audio } = setup();
    await controller.play('a');

    controller.setVolume(0.4);
    expect(audio.volume).toBe(0.4);
    expect(controller.state().volume).toBe(0.4);

    controller.setVolume(2);
    expect(audio.volume).toBe(1);
    controller.setVolume(-1);
    expect(audio.volume).toBe(0);
    controller.setVolume(0.6);
    expect(controller.state().muted).toBe(false);

    controller.toggleMute();
    expect(audio.muted).toBe(true);
    expect(controller.state().muted).toBe(true);

    controller.toggleMute();
    expect(audio.muted).toBe(false);
    expect(controller.state().muted).toBe(false);
  });

  it('applies volume and mute set before the audio element exists', async () => {
    const { controller, audio } = setup();
    controller.setVolume(0.25);
    controller.toggleMute();

    await controller.play('a');

    expect(audio.volume).toBe(0.25);
    expect(audio.muted).toBe(true);
    expect(controller.state()).toMatchObject({ volume: 0.25, muted: true });
  });

  it('keeps volume and mute across stop while clearing the queue and position', async () => {
    const { controller, audio, states } = setup();
    await startPlaying(controller, audio, 'a');
    controller.setVolume(0.35);
    controller.toggleMute();
    audio.currentTime = 5;
    audio.emit('timeupdate');
    states.length = 0;

    controller.stop();

    expect(audio.paused).toBe(true);
    expect(audio.src).toBe('');
    expect(controller.state()).toEqual({
      status: 'idle',
      trackId: null,
      message: null,
      positionMs: 0,
      durationMs: 0,
      volume: 0.35,
      muted: true,
      queueIndex: -1,
      queueLength: 0,
    });
    expect(states).toEqual([controller.state()]);
    expect(await controller.next()).toBe(false);
  });

  it('rebuilds the queue around the current track when the scope changes during playback', async () => {
    const { controller, audio } = setup();
    await startPlaying(controller, audio, 'c');

    controller.setScope([track('c'), track('a'), track('d')]);
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'c', queueIndex: 0, queueLength: 3 });

    await controller.next();
    audio.emit('playing');
    expect(controller.state().trackId).toBe('a');
  });

  it('stops playback and adopts the new playable scope when the current track is filtered out', async () => {
    const { controller, audio } = setup();
    await startPlaying(controller, audio, 'a');

    controller.setScope([track('c'), track('d', false), track('e')]);

    expect(audio.paused).toBe(true);
    expect(audio.src).toBe('');
    expect(controller.state()).toMatchObject({
      status: 'idle',
      trackId: null,
      queueIndex: -1,
      queueLength: 2,
    });
    expect(await controller.next()).toBe(true);
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ trackId: 'c', queueIndex: 0, queueLength: 2 });
    await controller.next();
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ trackId: 'e', queueIndex: 1, queueLength: 2 });
  });

  it('cycles playback modes and distinguishes natural end from manual next in single-loop mode', async () => {
    let randomCalls = 0;
    const fetchStream = async (id: string) => {
      randomCalls += 1;
      return streamOk(`https://cdn.example.com/${id}.flac`);
    };
    const { controller, audio } = setup(fetchStream, { random: () => 0 });
    await startPlaying(controller, audio, 'a');

    expect(controller.mode()).toBe('list');
    expect(controller.cycleMode()).toBe('one');
    audio.emit('ended');
    await flush();
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'a', queueIndex: 0 });

    expect(await controller.next()).toBe(true);
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'c', queueIndex: 1 });

    expect(controller.cycleMode()).toBe('shuffle');
    audio.emit('ended');
    await flush();
    audio.emit('playing');
    expect(controller.state().trackId).not.toBe('c');
    expect(randomCalls).toBeGreaterThan(1);
  });

  it('prefetches the next address in the final five seconds and reuses it on ended', async () => {
    const fetchCalls: { id: string; quality: string | undefined }[] = [];
    const now = () => 1_000_000;
    const { controller, audio } = setup(
      async (id) => {
        fetchCalls.push({ id, quality: undefined });
        return {
          ok: true,
          stream: { url: `https://cdn.example.com/${id}.flac`, expiresAt: now() + 600_000, quality: 'high' },
        };
      },
      { now },
    );
    await startPlaying(controller, audio, 'a');

    audio.currentTime = 114.9;
    audio.emit('timeupdate');
    await flush();
    expect(fetchCalls.map((call) => call.id)).toEqual(['a']);

    audio.currentTime = 115.1;
    audio.emit('timeupdate');
    await flush();
    expect(fetchCalls.map((call) => call.id)).toEqual(['a', 'c']);

    audio.currentTime = 120;
    audio.emit('ended');
    await flush();
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'c' });
    expect(audio.src).toBe('https://cdn.example.com/c.flac');
    expect(fetchCalls.map((call) => call.id)).toEqual(['a', 'c']);
  });

  it('refreshes an expiring address before it lapses without pausing or resetting position', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      const fetchTimes: number[] = [];
      const { controller, audio } = setup(async (id) => {
        fetchTimes.push(Date.now());
        const attempt = fetchTimes.length;
        return {
          ok: true,
          stream: {
            url: `https://cdn.example.com/${id}.flac?n=${attempt}`,
            expiresAt: Date.now() + 1_200,
            quality: 'high',
          },
        };
      });
      await startPlaying(controller, audio, 'a');
      controller.seek(30_000);

      await vi.advanceTimersByTimeAsync(959);
      expect(fetchTimes).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(fetchTimes).toHaveLength(2);
      expect(audio.src).toContain('?n=2');
      expect(audio.currentTime).toBe(30_000 / 1000);
      expect(audio.paused).toBe(false);
      expect(controller.state()).toMatchObject({
        status: 'playing',
        trackId: 'a',
        positionMs: 30_000,
      });
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('requests a manual quality, reports one downgrade, and preserves the playback position', async () => {
    const qualities: string[] = [];
    const { controller, audio, states } = setup(async (id, quality) => {
      qualities.push(quality ?? 'missing');
      return streamOk(`https://cdn.example.com/${id}.flac?quality=${quality ?? 'missing'}`);
    });
    await startPlaying(controller, audio, 'a');
    audio.currentTime = 42;
    audio.emit('timeupdate');

    controller.setQuality('lossless');
    await flush();
    audio.emit('playing');

    expect(qualities).toEqual(['auto', 'lossless']);
    expect(audio.src).toBe('https://cdn.example.com/a.flac?quality=lossless');
    expect(audio.currentTime).toBe(42);
    expect(controller.quality()).toBe('lossless');
    expect(states.at(-1)?.message).toBe('当前音质不可用，已自动降级为高品');

    await controller.next();
    audio.emit('playing');
    expect(controller.state().message).toBeNull();
    expect(states.some((state) => state.status === 'failed')).toBe(false);
  });

  it('refetches once after a media error and resumes at the saved position', async () => {
    let calls = 0;
    const now = () => 2_000_000;
    const { controller, audio } = setup(async (id) => {
      calls += 1;
      return {
        ok: true,
        stream: {
          url: `https://cdn.example.com/${id}.flac?n=${calls}`,
          expiresAt: now() + 600_000,
          quality: 'high',
        },
      };
    }, { now });
    await startPlaying(controller, audio, 'a');
    controller.seek(37_500);

    audio.emit('error');
    await flush();

    expect(calls).toBe(2);
    expect(audio.src).toBe('https://cdn.example.com/a.flac?n=2');
    expect(audio.currentTime).toBe(37.5);
    expect(audio.paused).toBe(false);
    expect(controller.state().status).toBe('playing');
  });

  it('disposes the audio element, removes listeners and ignores later calls', async () => {
    const { controller, audio, states } = setup();
    await startPlaying(controller, audio, 'a');

    controller.dispose();

    expect(audio.removed).toBe(true);
    expect(audio.listenerCount('playing')).toBe(0);
    expect(audio.listenerCount('ended')).toBe(0);
    expect(audio.listenerCount('timeupdate')).toBe(0);
    expect(audio.listenerCount('seeked')).toBe(0);
    const count = states.length;
    expect(await controller.play('c')).toBe(false);
    await controller.toggle();
    controller.setVolume(0.2);
    expect(states.length).toBe(count);
    expect(controller.state()).toMatchObject({ status: 'idle', trackId: null, queueIndex: -1, queueLength: 0 });
  });
});

describe('isPlaybackState', () => {
  const valid: PlaybackState = {
    status: 'playing',
    trackId: 'qq:tr-1',
    message: null,
    positionMs: 1000,
    durationMs: 2000,
    volume: 0.5,
    muted: false,
    queueIndex: 0,
    queueLength: 3,
  };

  it('accepts well-formed playback states', () => {
    expect(isPlaybackState(valid)).toBe(true);
    expect(isPlaybackState({ ...valid, status: 'idle', trackId: null, queueIndex: -1, queueLength: 0 })).toBe(true);
    expect(isPlaybackState({ ...valid, status: 'failed', message: '播放失败' })).toBe(true);
  });

  it('rejects malformed playback states', () => {
    expect(isPlaybackState(null)).toBe(false);
    expect(isPlaybackState('playing')).toBe(false);
    expect(isPlaybackState([])).toBe(false);
    expect(isPlaybackState({ ...valid, status: 'buffering' })).toBe(false);
    expect(isPlaybackState({ ...valid, trackId: 3 })).toBe(false);
    expect(isPlaybackState({ ...valid, message: 1 })).toBe(false);
    expect(isPlaybackState({ ...valid, positionMs: -1 })).toBe(false);
    expect(isPlaybackState({ ...valid, positionMs: Number.NaN })).toBe(false);
    expect(isPlaybackState({ ...valid, durationMs: Number.POSITIVE_INFINITY })).toBe(false);
    expect(isPlaybackState({ ...valid, volume: 1.2 })).toBe(false);
    expect(isPlaybackState({ ...valid, volume: -0.1 })).toBe(false);
    expect(isPlaybackState({ ...valid, muted: 'no' })).toBe(false);
    expect(isPlaybackState({ ...valid, queueIndex: 0.5 })).toBe(false);
    expect(isPlaybackState({ ...valid, queueLength: -1 })).toBe(false);
    const { volume: _volume, ...missing } = valid;
    void _volume;
    expect(isPlaybackState(missing)).toBe(false);
  });
});
