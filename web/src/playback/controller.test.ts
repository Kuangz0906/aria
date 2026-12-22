import { describe, expect, it } from 'vitest';
import type { StreamResult } from '../api/stream.ts';
import type { WallTrack } from '../wall/layout.ts';
import { createPlaybackController, isPlaybackQueueSnapshot, isPlaybackState } from './controller.ts';
import type { PlaybackQueueSnapshot, PlaybackState, PlayerAudioElement } from './controller.ts';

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
  };
}

function streamOk(url = 'https://cdn.example.com/a.flac'): StreamResult {
  return { ok: true, stream: { url, expiresAt: 10_000, quality: 'high' } };
}

const SCOPE: WallTrack[] = [track('a'), track('b', false), track('c'), track('d')];

function setup(fetchStream: (trackId: string) => Promise<StreamResult> = async (id) => streamOk(`https://cdn.example.com/${id}.flac`)) {
  const audio = new FakeAudio();
  const states: PlaybackState[] = [];
  const queues: PlaybackQueueSnapshot[] = [];
  const controller = createPlaybackController({
    fetchStream,
    createAudio: () => audio,
    dispatch: (state) => states.push(state),
    dispatchQueue: (snapshot) => queues.push(snapshot),
  });
  controller.setScope(SCOPE);
  return { audio, states, queues, controller };
}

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

  it('rejects unplayable or out-of-scope tracks without changing state', async () => {
    const { controller, states, audio } = setup();

    expect(await controller.play('b')).toBe(false);
    expect(await controller.play('zzz')).toBe(false);
    expect(states).toEqual([]);
    expect(audio.playCalls).toBe(0);
    expect(controller.state().status).toBe('idle');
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

  it('publishes the queue snapshot when playback starts and changes index', async () => {
    const { controller, audio, queues } = setup();

    await startPlaying(controller, audio, 'c');

    expect(controller.queue()).toMatchObject({
      index: 0,
      tracks: [{ id: 'c' }, { id: 'd' }, { id: 'a' }],
    });
    expect(queues.at(-1)).toEqual(controller.queue());
    const revisions = queues.map((snapshot) => snapshot.revision);
    expect(revisions).toEqual([...revisions].sort((a, b) => a - b));

    await controller.next();
    expect(controller.queue().index).toBe(1);
    expect(queues.at(-1)?.index).toBe(1);
  });

  it('inserts a different track after the current one without interrupting playback', async () => {
    const { controller, audio, queues } = setup();
    await startPlaying(controller, audio, 'a');
    audio.currentTime = 12.5;
    audio.emit('timeupdate');
    const streamSrc = audio.src;
    const playCalls = audio.playCalls;
    const pauseCalls = audio.pauseCalls;

    expect(controller.playNext('d')).toBe(true);

    expect(controller.queue().tracks.map((item) => item.id)).toEqual(['a', 'd', 'c']);
    expect(controller.state()).toMatchObject({
      status: 'playing',
      trackId: 'a',
      positionMs: 12_500,
      queueIndex: 0,
      queueLength: 3,
    });
    expect(audio.src).toBe(streamSrc);
    expect(audio.playCalls).toBe(playCalls);
    expect(audio.pauseCalls).toBe(pauseCalls);
    expect(queues.at(-1)?.tracks.map((item) => item.id)).toEqual(['a', 'd', 'c']);

    await controller.next();
    audio.emit('playing');
    expect(controller.state()).toMatchObject({ trackId: 'd', queueIndex: 1 });
  });

  it('does not publish a queue change when the requested track is already next', async () => {
    const { controller, audio, queues } = setup();
    await startPlaying(controller, audio, 'a');
    const before = controller.queue();
    const published = queues.length;

    expect(controller.playNext('c')).toBe(true);

    expect(controller.queue()).toEqual(before);
    expect(queues).toHaveLength(published);
  });

  it('moves an earlier queued track behind the current one and corrects the state index', async () => {
    const { controller, audio } = setup();
    await startPlaying(controller, audio, 'c');
    await controller.next();
    audio.emit('playing');
    expect(controller.queue()).toMatchObject({ index: 1, tracks: [{ id: 'c' }, { id: 'd' }, { id: 'a' }] });

    expect(controller.playNext('c')).toBe(true);

    expect(controller.queue().tracks.map((item) => item.id)).toEqual(['d', 'c', 'a']);
    expect(controller.queue().index).toBe(0);
    expect(controller.state()).toMatchObject({ trackId: 'd', queueIndex: 0, queueLength: 3 });
  });

  it('plays an arbitrary queue item in place and ignores a click on the current item', async () => {
    const { controller, audio } = setup(async (id) => streamOk(`https://cdn.example.com/${id}.flac`));
    await startPlaying(controller, audio, 'a');
    const tracks = controller.queue().tracks;

    expect(await controller.playQueueItem('d')).toBe(true);
    audio.emit('playing');

    expect(controller.state()).toMatchObject({ trackId: 'd', queueIndex: 2, queueLength: 3 });
    expect(controller.queue().tracks).toEqual(tracks);
    const playCalls = audio.playCalls;
    expect(await controller.playQueueItem('d')).toBe(true);
    expect(audio.playCalls).toBe(playCalls);
    expect(await controller.playQueueItem('unknown')).toBe(false);
  });

  it('rejects play-next and queue jumps while idle, unplayable or out of scope', async () => {
    const { controller, audio } = setup();

    expect(controller.playNext('a')).toBe(false);
    expect(await controller.playQueueItem('a')).toBe(false);
    await startPlaying(controller, audio, 'a');
    expect(controller.playNext('b')).toBe(false);
    expect(controller.playNext('unknown')).toBe(false);
  });

  it('can reorder a queued track after the current track leaves the visible scope', async () => {
    const { controller, audio } = setup();
    await startPlaying(controller, audio, 'a');
    controller.setScope([track('c')]);

    expect(controller.playNext('d')).toBe(true);
    expect(controller.queue().tracks.map((item) => item.id)).toEqual(['a', 'd', 'c']);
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

describe('isPlaybackQueueSnapshot', () => {
  const valid: PlaybackQueueSnapshot = {
    tracks: [track('a')],
    index: 0,
    revision: 1,
  };

  it('accepts queue snapshots and rejects malformed data', () => {
    expect(isPlaybackQueueSnapshot(valid)).toBe(true);
    expect(isPlaybackQueueSnapshot({ tracks: [], index: -1, revision: 0 })).toBe(true);
    expect(isPlaybackQueueSnapshot({ ...valid, index: 1.5 })).toBe(false);
    expect(isPlaybackQueueSnapshot({ ...valid, index: 1 })).toBe(false);
    expect(isPlaybackQueueSnapshot({ ...valid, index: -1 })).toBe(false);
    expect(isPlaybackQueueSnapshot({ tracks: [], index: 0, revision: 0 })).toBe(false);
    expect(isPlaybackQueueSnapshot({ ...valid, revision: -1 })).toBe(false);
    expect(isPlaybackQueueSnapshot({ ...valid, tracks: [null] })).toBe(false);
    expect(isPlaybackQueueSnapshot({ ...valid, tracks: [{ id: 'a' }] })).toBe(false);
    expect(
      isPlaybackQueueSnapshot({ ...valid, tracks: [{ ...track('a'), coverUrl: undefined }] }),
    ).toBe(false);
    expect(
      isPlaybackQueueSnapshot({ ...valid, tracks: [{ ...track('a'), platform: 'unknown' }] }),
    ).toBe(false);
  });
});
