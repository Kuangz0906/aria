import { describe, expect, it } from 'vitest';
import type { StreamResult } from '../api/stream.ts';
import type { WallTrack } from '../wall/layout.ts';
import { createPlaybackController, isPlaybackState } from './controller.ts';
import type { PlaybackNotice, PlaybackState, PlayerAudioElement } from './controller.ts';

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
    if (this.playError !== null) {
      const error = this.playError;
      this.playError = null;
      throw error;
    }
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
  };
}

function streamOk(url = 'https://cdn.example.com/a.flac'): StreamResult {
  return { ok: true, stream: { url, expiresAt: 10_000, quality: 'high' } };
}

const SCOPE: WallTrack[] = [track('a'), track('b', false), track('c'), track('d')];
const SIX_TRACKS: WallTrack[] = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'].map((id) => track(id));

function setup(fetchStream: (trackId: string) => Promise<StreamResult> = async (id) => streamOk(`https://cdn.example.com/${id}.flac`)) {
  const audio = new FakeAudio();
  const states: PlaybackState[] = [];
  const notices: PlaybackNotice[] = [];
  const controller = createPlaybackController({
    fetchStream,
    createAudio: () => audio,
    dispatch: (state) => states.push(state),
    notify: (notice) => notices.push(notice),
  });
  controller.setScope(SCOPE);
  return { audio, states, notices, controller };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function startPlaying(controller: ReturnType<typeof setup>['controller'], audio: FakeAudio, id: string) {
  await controller.play(id);
  audio.duration = 120;
  audio.emit('durationchange');
  audio.emit('playing');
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

  it('skips a locally unplayable card to the next playable track and ignores out-of-scope ids', async () => {
    const { controller, audio, notices } = setup();

    expect(await controller.play('b')).toBe(true);
    expect(controller.state()).toMatchObject({
      status: 'loading',
      trackId: 'c',
      queueIndex: 0,
      queueLength: 3,
    });
    expect(audio.src).toBe('https://cdn.example.com/c.flac');
    expect(notices).toEqual([{ kind: 'skip', message: '《Title b》无法播放，已跳到下一首' }]);

    expect(await controller.play('zzz')).toBe(false);
    expect(controller.state().trackId).toBe('c');
  });

  it('stops with an unplayable failure when no playable track exists', async () => {
    const audio = new FakeAudio();
    const notices: PlaybackNotice[] = [];
    const controller = createPlaybackController({
      fetchStream: async () => streamOk(),
      createAudio: () => audio,
      dispatch: () => undefined,
      notify: (notice) => notices.push(notice),
    });
    controller.setScope([track('only-unplayable', false)]);

    expect(await controller.play('only-unplayable')).toBe(false);
    expect(controller.state()).toMatchObject({
      status: 'failed',
      trackId: 'only-unplayable',
      message: '该歌曲不可播放',
      queueIndex: -1,
      queueLength: 0,
    });
    expect(audio.playCalls).toBe(0);
    expect(notices).toEqual([{ kind: 'failure', message: '该歌曲不可播放' }]);
  });

  it('auto-skips one stream failure to the next track and reports the skipped title', async () => {
    const requests: string[] = [];
    const { controller, audio, notices } = setup(async (id) => {
      requests.push(id);
      if (id === 'a') return { ok: false, reason: 'unplayable', message: null };
      return streamOk(`https://cdn.example.com/${id}.flac`);
    });

    expect(await controller.play('a')).toBe(false);
    await flush();

    expect(requests).toEqual(['a', 'c']);
    expect(controller.state()).toMatchObject({
      status: 'loading',
      trackId: 'c',
      queueIndex: 1,
      queueLength: 3,
    });
    expect(audio.src).toBe('https://cdn.example.com/c.flac');
    expect(notices).toEqual([{ kind: 'skip', message: '《Title a》无法播放，已跳到下一首' }]);
  });

  it('auto-skips only once when the media element reports an error during loading', async () => {
    const requests: string[] = [];
    const { controller, audio, notices } = setup(async (id) => {
      requests.push(id);
      return streamOk(`https://cdn.example.com/${id}.flac`);
    });

    expect(await controller.play('a')).toBe(true);
    audio.emit('error');
    audio.emit('error');
    await flush();

    expect(requests).toEqual(['a', 'c']);
    expect(controller.state()).toMatchObject({ status: 'loading', trackId: 'c', queueIndex: 1 });
    expect(notices).toEqual([{ kind: 'skip', message: '《Title a》无法播放，已跳到下一首' }]);
  });

  it('auto-skips when media fails after playback has started', async () => {
    const requests: string[] = [];
    const { controller, audio, notices } = setup(async (id) => {
      requests.push(id);
      return streamOk(`https://cdn.example.com/${id}.flac`);
    });
    await startPlaying(controller, audio, 'a');

    audio.emit('error');
    await flush();

    expect(requests).toEqual(['a', 'c']);
    expect(controller.state()).toMatchObject({ status: 'loading', trackId: 'c', queueIndex: 1 });
    expect(notices).toEqual([{ kind: 'skip', message: '《Title a》无法播放，已跳到下一首' }]);
  });

  it('stops without looping when the only playable track fails to stream', async () => {
    const requests: string[] = [];
    const audio = new FakeAudio();
    const notices: PlaybackNotice[] = [];
    const controller = createPlaybackController({
      fetchStream: async (id) => {
        requests.push(id);
        return { ok: false, reason: 'network', message: null };
      },
      createAudio: () => audio,
      dispatch: () => undefined,
      notify: (notice) => notices.push(notice),
    });
    controller.setScope([track('only')]);

    expect(await controller.play('only')).toBe(false);
    await flush();

    expect(requests).toEqual(['only']);
    expect(controller.state()).toMatchObject({
      status: 'failed',
      trackId: 'only',
      message: '网络异常，请检查连接',
    });
    expect(notices).toEqual([{ kind: 'failure', message: '网络异常，请检查连接' }]);
    expect(audio.src).toBe('');
    expect(audio.paused).toBe(true);
  });

  it('stops after five consecutive failures without requesting the sixth track', async () => {
    const requests: string[] = [];
    const notices: PlaybackNotice[] = [];
    const audio = new FakeAudio();
    let failIds = new Set(SIX_TRACKS.map((item) => item.id));
    const controller = createPlaybackController({
      fetchStream: async (id) => {
        requests.push(id);
        return failIds.has(id)
          ? { ok: false, reason: 'network', message: null }
          : streamOk(`https://cdn.example.com/${id}.flac`);
      },
      createAudio: () => audio,
      dispatch: () => undefined,
      notify: (notice) => notices.push(notice),
    });
    controller.setScope(SIX_TRACKS);

    expect(await controller.play('q1')).toBe(false);
    await flush();

    expect(requests).toEqual(['q1', 'q2', 'q3', 'q4', 'q5']);
    expect(controller.state()).toMatchObject({
      status: 'failed',
      trackId: 'q5',
      message: '连续 5 首无法播放，请检查账号或网络',
      queueIndex: 4,
      queueLength: 6,
    });
    expect(notices.map((notice) => notice.kind)).toEqual(['skip', 'skip', 'skip', 'skip', 'limit']);
    expect(notices.at(-1)?.message).toBe('连续 5 首无法播放，已暂停，请检查账号或网络');
    expect(audio.src).toBe('');
    expect(audio.paused).toBe(true);
    expect(audio.playCalls).toBe(0);

    failIds = new Set(['q6']);
    await controller.next();
    await flush();

    expect(requests).toEqual(['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q1']);
    expect(controller.state()).toMatchObject({ status: 'loading', trackId: 'q1' });
    expect(notices.at(-1)).toEqual({
      kind: 'skip',
      message: '《Title q6》无法播放，已跳到下一首',
    });
  });

  it('resets consecutive failures after automatic playback succeeds', async () => {
    const requests: string[] = [];
    const audio = new FakeAudio();
    const failures = new Map([
      ['q1', 1],
      ['q2', Number.POSITIVE_INFINITY],
      ['q3', Number.POSITIVE_INFINITY],
      ['q4', Number.POSITIVE_INFINITY],
      ['q6', Number.POSITIVE_INFINITY],
    ]);
    const controller = createPlaybackController({
      fetchStream: async (id) => {
        requests.push(id);
        const remaining = failures.get(id) ?? 0;
        if (remaining > 0) {
          failures.set(id, remaining - 1);
          return { ok: false, reason: 'network', message: null };
        }
        return streamOk(`https://cdn.example.com/${id}.flac`);
      },
      createAudio: () => audio,
      dispatch: () => undefined,
      notify: () => undefined,
    });
    controller.setScope(SIX_TRACKS);

    await controller.play('q1');
    await flush();
    expect(controller.state()).toMatchObject({ status: 'loading', trackId: 'q5' });
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'q5' });

    audio.emit('ended');
    await flush();

    expect(requests).toEqual(['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q1']);
    expect(controller.state()).toMatchObject({ status: 'loading', trackId: 'q1' });
  });

  it('ignores a late failure from an attempt the user already replaced', async () => {
    const pending = new Map<string, (result: StreamResult) => void>();
    const audio = new FakeAudio();
    const notices: PlaybackNotice[] = [];
    const controller = createPlaybackController({
      fetchStream: (id) =>
        new Promise<StreamResult>((resolve) => {
          pending.set(id, resolve);
        }),
      createAudio: () => audio,
      dispatch: () => undefined,
      notify: (notice) => notices.push(notice),
    });
    controller.setScope(SCOPE);

    const first = controller.play('a');
    const second = controller.play('c');
    pending.get('a')?.({ ok: false, reason: 'network', message: null });
    expect(await first).toBe(false);
    expect(controller.state()).toMatchObject({ status: 'loading', trackId: 'c' });
    expect(notices).toEqual([]);

    pending.get('c')?.(streamOk());
    expect(await second).toBe(true);
    expect(controller.state()).toMatchObject({ status: 'loading', trackId: 'c' });
    expect(notices).toEqual([]);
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

  it('auto-skips when resuming playback rejects', async () => {
    const { controller, audio, notices } = setup();
    await startPlaying(controller, audio, 'a');
    await controller.toggle();
    audio.playError = new Error('NotAllowedError');

    await controller.toggle();
    await flush();

    expect(controller.state()).toMatchObject({
      status: 'loading',
      trackId: 'c',
      message: null,
      queueIndex: 1,
      queueLength: 3,
    });
    expect(audio.src).toBe('https://cdn.example.com/c.flac');
    expect(notices).toEqual([{ kind: 'skip', message: '《Title a》无法播放，已跳到下一首' }]);
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ status: 'playing', trackId: 'c', message: null });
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

  it('keeps the existing queue when the current track leaves the scope', async () => {
    const { controller, audio } = setup();
    await startPlaying(controller, audio, 'a');

    controller.setScope([track('c'), track('d')]);

    await controller.next();
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ trackId: 'c', queueIndex: 1, queueLength: 3 });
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
