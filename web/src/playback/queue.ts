import type { WallTrack } from '../wall/layout.ts';

export interface PlaybackQueue {
  readonly tracks: readonly WallTrack[];
  readonly index: number;
}

export const EMPTY_QUEUE: PlaybackQueue = { tracks: [], index: -1 };

export function createQueue(scope: readonly WallTrack[], startTrackId: string | null): PlaybackQueue {
  const tracks = scope.filter((track) => track.playable === true);
  if (tracks.length === 0) return EMPTY_QUEUE;
  if (startTrackId !== null) {
    const start = tracks.findIndex((track) => track.id === startTrackId);
    if (start > 0) {
      return { tracks: [...tracks.slice(start), ...tracks.slice(0, start)], index: 0 };
    }
  }
  return { tracks, index: 0 };
}

export function queueCurrent(queue: PlaybackQueue): WallTrack | null {
  if (queue.index < 0 || queue.index >= queue.tracks.length) return null;
  return queue.tracks[queue.index] ?? null;
}

export function queueMove(queue: PlaybackQueue, delta: number): PlaybackQueue {
  const length = queue.tracks.length;
  if (length === 0 || delta === 0) return queue;
  const index = (((queue.index + delta) % length) + length) % length;
  return { tracks: queue.tracks, index };
}

export function queuePlayNext(queue: PlaybackQueue, track: WallTrack): PlaybackQueue {
  if (track.playable !== true) return queue;
  if (queue.tracks.length === 0) return { tracks: [track], index: 0 };
  const current = queueCurrent(queue);
  if (current === null) return queue;
  if (current.id === track.id) return queue;

  const queued = queue.tracks.find((item) => item.id === track.id) ?? track;
  const remaining = queue.tracks.filter((item) => item.id !== track.id);
  const currentIndex = remaining.findIndex((item) => item.id === current.id);
  if (currentIndex < 0) return queue;
  const insertAt = currentIndex + 1;
  const tracks = [...remaining.slice(0, insertAt), queued, ...remaining.slice(insertAt)];
  if (
    tracks.length === queue.tracks.length &&
    tracks.every((item, index) => item === queue.tracks[index])
  ) {
    return queue;
  }
  return { tracks, index: currentIndex };
}
