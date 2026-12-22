import type { PlaybackStatus } from '../playback/controller.ts';

export interface PlaybackFocusSnapshot {
  status: PlaybackStatus;
  trackId: string | null;
}

export function shouldFocusPlaybackTrack(
  lastSyncedTrackId: string | null,
  snapshot: PlaybackFocusSnapshot,
): boolean {
  if (snapshot.trackId === null || snapshot.status === 'failed') return false;
  return snapshot.status === 'loading' || snapshot.trackId !== lastSyncedTrackId;
}
