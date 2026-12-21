export type Provider = 'qq' | 'netease';

export interface Account {
  id: string;
  provider: Provider;
  nickname: string;
  avatarUrl: string;
  vip: boolean;
  status: 'ok' | 'reloginRequired';
  boundAt: number;
}

export interface Playlist {
  id: string;
  provider: Provider;
  accountId: string;
  remoteId: string;
  name: string;
  coverUrl: string;
  trackCount: number;
  enabled: boolean;
  lastSyncedAt?: number;
}

export interface Track {
  id: string;
  provider: Provider;
  remoteId: string;
  name: string;
  artists: string[];
  album: string;
  coverUrl: string;
  durationMs: number;
  playable: boolean;
  playlistIds: string[];
  order: number;
}

export interface LibraryTrack extends Track {
  playlistOrders: Record<string, number>;
}

export type Quality = 'auto' | 'standard' | 'high' | 'lossless' | 'hires';
export type ResolvedQuality = Exclude<Quality, 'auto'>;

export type Lyrics =
  | { kind: 'lyrics'; lrc: string; translation: string | null }
  | { kind: 'none' };
