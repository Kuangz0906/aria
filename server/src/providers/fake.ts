import type { Account, Lyrics, Playlist, Quality, ResolvedQuality, Track } from '../../../shared/src/index.ts';
import type { Credential, LoginPollResult, ProviderAdapter, ProviderFailure, ProviderFault, StreamUrl } from './types.ts';
import { parseCredential, ProviderError } from './types.ts';

export const FAKE_PROVIDER_ID = 'fake';

const ACCOUNT_ID = 'qq:10001';
const FAKE_QR_IMAGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZcAAAAASUVORK5CYII=';

const PLAYLISTS: Playlist[] = [
  {
    id: 'qq:pl-commute',
    provider: 'qq',
    accountId: ACCOUNT_ID,
    remoteId: 'pl-commute',
    name: '晨间通勤',
    coverUrl: 'https://fake.invalid/cover/pl-commute.png',
    trackCount: 3,
    enabled: true,
  },
  {
    id: 'qq:pl-focus',
    provider: 'qq',
    accountId: ACCOUNT_ID,
    remoteId: 'pl-focus',
    name: '夜间专注',
    coverUrl: 'https://fake.invalid/cover/pl-focus.png',
    trackCount: 2,
    enabled: true,
  },
];

function createTrack(input: {
  remoteId: string;
  name: string;
  artists: string[];
  album: string;
  durationMs: number;
  playable: boolean;
  playlistId: string;
  order: number;
}): Track {
  return {
    id: `qq:${input.remoteId}`,
    provider: 'qq',
    remoteId: input.remoteId,
    name: input.name,
    artists: [...input.artists],
    album: input.album,
    coverUrl: `https://fake.invalid/cover/${input.remoteId}.png`,
    durationMs: input.durationMs,
    playable: input.playable,
    playlistIds: [input.playlistId],
    order: input.order,
  };
}

const TRACKS: Track[] = [
  createTrack({
    remoteId: 'tr-1',
    name: '晨间微风',
    artists: ['契约歌手'],
    album: '契约专辑',
    durationMs: 182_000,
    playable: true,
    playlistId: 'qq:pl-commute',
    order: 0,
  }),
  createTrack({
    remoteId: 'tr-2',
    name: '通勤节拍',
    artists: ['晨光乐队'],
    album: '通勤现场',
    durationMs: 205_000,
    playable: true,
    playlistId: 'qq:pl-commute',
    order: 1,
  }),
  createTrack({
    remoteId: 'tr-3',
    name: '失声旧曲',
    artists: ['离线声部'],
    album: '静默档案',
    durationMs: 240_000,
    playable: false,
    playlistId: 'qq:pl-commute',
    order: 2,
  }),
  createTrack({
    remoteId: 'tr-4',
    name: '夜间星光',
    artists: ['深夜电台'],
    album: '夜间专注',
    durationMs: 198_000,
    playable: true,
    playlistId: 'qq:pl-focus',
    order: 0,
  }),
  createTrack({
    remoteId: 'tr-5',
    name: '专注低语',
    artists: ['专注钢琴'],
    album: '安静书桌',
    durationMs: 176_000,
    playable: true,
    playlistId: 'qq:pl-focus',
    order: 1,
  }),
];

function copyPlaylist(playlist: Playlist): Playlist {
  return { ...playlist };
}

function copyTrack(track: Track): Track {
  return { ...track, artists: [...track.artists], playlistIds: [...track.playlistIds] };
}

function copyAccount(account: Account): Account {
  return { ...account };
}

function faultFailure(fault: ProviderFault): ProviderFailure {
  switch (fault) {
    case 'rateLimited':
      return { kind: 'rateLimited', retryAfterMs: 1000, message: '请求过于频繁，请稍后重试' };
    case 'network':
      return { kind: 'network', message: '网络异常，请检查连接' };
    default: {
      const exhaustive: never = fault;
      throw new Error(`unknown fake fault: ${String(exhaustive)}`);
    }
  }
}

function resolveQuality(quality: Quality): ResolvedQuality {
  switch (quality) {
    case 'auto':
      return 'high';
    case 'standard':
    case 'high':
    case 'lossless':
    case 'hires':
      return quality;
    default: {
      const exhaustive: never = quality;
      throw new Error(`unknown quality: ${String(exhaustive)}`);
    }
  }
}

export function createFakeAdapter(options: { fault?: ProviderFault } = {}): ProviderAdapter {
  const issuedCredentials = new Set<Credential>();
  const boundAtByCredential = new Map<Credential, number>();
  const sessions = new Map<string, { key: string; qrImage: string; expiresAt: number; polls: number; boundAt: number | null }>();
  let loginSequence = 0;

  function failIfFaulted(): void {
    if (options.fault !== undefined) {
      throw new ProviderError(faultFailure(options.fault));
    }
  }

  function ensureIssued(credential: Credential): void {
    if (!issuedCredentials.has(credential)) {
      throw new ProviderError({ kind: 'notLoggedIn', message: '登录态无效或已过期，需要重新登录' });
    }
  }

  return {
    async createLoginQr() {
      failIfFaulted();
      loginSequence += 1;
      const key = `fake-qr-${loginSequence}`;
      const session = {
        key,
        qrImage: FAKE_QR_IMAGE,
        expiresAt: Date.now() + 120_000,
        polls: 0,
        boundAt: null,
      };
      sessions.set(key, session);
      return { key: session.key, qrImage: session.qrImage, expiresAt: session.expiresAt };
    },

    async pollLoginQr(key: string): Promise<LoginPollResult> {
      failIfFaulted();
      const session = sessions.get(key);
      if (session === undefined) {
        return { status: 'expired' };
      }
      const credential = parseCredential(`fake-cred:${key}`);
      if (session.boundAt !== null) {
        return { status: 'confirmed', credential };
      }
      if (session.polls === 0) {
        session.polls += 1;
        return { status: 'waiting' };
      }
      if (session.polls === 1) {
        session.polls += 1;
        return { status: 'scanned' };
      }
      const boundAt = Date.now();
      session.boundAt = boundAt;
      issuedCredentials.add(credential);
      boundAtByCredential.set(credential, boundAt);
      return { status: 'confirmed', credential };
    },

    async getProfile(credential: Credential): Promise<Account> {
      failIfFaulted();
      ensureIssued(credential);
      const boundAt = boundAtByCredential.get(credential) ?? Date.now();
      return copyAccount({
        id: ACCOUNT_ID,
        provider: 'qq',
        nickname: '契约测试账号',
        avatarUrl: 'https://fake.invalid/avatar/10001.png',
        vip: true,
        status: 'ok',
        boundAt,
      });
    },

    async listPlaylists(credential: Credential): Promise<Playlist[]> {
      failIfFaulted();
      ensureIssued(credential);
      return PLAYLISTS.map(copyPlaylist);
    },

    async getPlaylistTracks(credential: Credential, playlistId: string): Promise<Track[]> {
      failIfFaulted();
      ensureIssued(credential);
      return TRACKS.filter((track) => track.playlistIds.includes(playlistId)).map(copyTrack);
    },

    async getStreamUrl(credential: Credential, trackId: string, quality: Quality): Promise<StreamUrl> {
      failIfFaulted();
      ensureIssued(credential);
      const track = TRACKS.find((candidate) => candidate.id === trackId);
      if (track === undefined || !track.playable) {
        throw new ProviderError({ kind: 'unplayable', trackId, message: `曲目不可播放：${trackId}` });
      }
      const resolved = resolveQuality(quality);
      return {
        url: `https://fake.invalid/stream/${track.remoteId}?quality=${resolved}`,
        expiresAt: Date.now() + 300_000,
        quality: resolved,
      };
    },

    async getLyrics(credential: Credential, trackId: string): Promise<Lyrics> {
      failIfFaulted();
      ensureIssued(credential);
      const track = TRACKS.find((candidate) => candidate.id === trackId);
      if (track === undefined || !track.playable) {
        throw new ProviderError({ kind: 'unplayable', trackId, message: `曲目不可播放：${trackId}` });
      }
      if (track.id === 'qq:tr-4') {
        return { kind: 'none' };
      }
      return {
        kind: 'lyrics',
        lrc: `[00:00.00]${track.name}\n[00:03.00]契约测试歌词`,
        translation: null,
      };
    },
  };
}
