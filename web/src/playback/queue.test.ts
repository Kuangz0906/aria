import { describe, expect, it } from 'vitest';
import type { WallTrack } from '../wall/layout.ts';
import { EMPTY_QUEUE, createQueue, queueCurrent, queueMove } from './queue.ts';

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

const scope: WallTrack[] = [
  track('a'),
  track('b', false),
  track('c'),
  track('d'),
];

describe('createQueue', () => {
  it('keeps only playable tracks in scope order and starts at the first playable', () => {
    const queue = createQueue(scope, null);

    expect(queue.tracks.map((item) => item.id)).toEqual(['a', 'c', 'd']);
    expect(queue.index).toBe(0);
    expect(queueCurrent(queue)?.id).toBe('a');
  });

  it('rotates the queue so the clicked track is first', () => {
    const queue = createQueue(scope, 'c');

    expect(queue.tracks.map((item) => item.id)).toEqual(['c', 'd', 'a']);
    expect(queue.index).toBe(0);
    expect(queueCurrent(queue)?.id).toBe('c');
  });

  it('does not rotate when the clicked track is already first', () => {
    const queue = createQueue(scope, 'a');
    expect(queue.tracks.map((item) => item.id)).toEqual(['a', 'c', 'd']);
  });

  it('falls back to the first playable when the start track is missing, unplayable or unknown', () => {
    expect(createQueue(scope, 'b').tracks.map((item) => item.id)).toEqual(['a', 'c', 'd']);
    expect(createQueue(scope, 'zzz').tracks.map((item) => item.id)).toEqual(['a', 'c', 'd']);
    expect(createQueue(scope, 'b').index).toBe(0);
  });

  it('returns the empty queue when nothing is playable', () => {
    expect(createQueue([track('x', false)], 'x')).toBe(EMPTY_QUEUE);
    expect(createQueue([], null)).toBe(EMPTY_QUEUE);
    expect(queueCurrent(EMPTY_QUEUE)).toBeNull();
  });
});

describe('queueMove', () => {
  it('moves forward and wraps from the last track to the first', () => {
    let queue = createQueue(scope, 'a');
    queue = queueMove(queue, 1);
    expect(queue.index).toBe(1);
    expect(queueCurrent(queue)?.id).toBe('c');
    queue = queueMove(queue, 1);
    queue = queueMove(queue, 1);
    expect(queueCurrent(queue)?.id).toBe('a');
  });

  it('moves backward and wraps from the first track to the last', () => {
    const queue = createQueue(scope, 'a');
    const previous = queueMove(queue, -1);
    expect(previous.index).toBe(2);
    expect(queueCurrent(previous)?.id).toBe('d');

    const previousAgain = queueMove(previous, -1);
    expect(queueCurrent(previousAgain)?.id).toBe('c');
  });

  it('keeps a single-track queue on the same track', () => {
    const single = createQueue([track('only')], 'only');
    expect(queueCurrent(queueMove(single, 1))?.id).toBe('only');
    expect(queueCurrent(queueMove(single, -1))?.id).toBe('only');
  });

  it('returns an equivalent queue when delta is zero or the queue is empty', () => {
    const queue = createQueue(scope, 'c');
    const same = queueMove(queue, 0);
    expect(same.index).toBe(0);
    expect(same.tracks.map((item) => item.id)).toEqual(['c', 'd', 'a']);
    expect(queueMove(EMPTY_QUEUE, 1)).toBe(EMPTY_QUEUE);
  });
});
