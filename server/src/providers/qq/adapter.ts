import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import type { Account, Lyrics, Playlist, Quality, Track } from '../../../../shared/src/index.ts';
import type { Credential, LoginPollResult, ProviderAdapter, ProviderFailure, ProviderFault, StreamUrl } from '../types.ts';
import { isProviderError, ProviderError } from '../types.ts';
import { createLazySidecarTransport } from './sidecar.ts';
import type { QqTransport, SidecarRequest, SidecarResponse } from './types.ts';
import {
  parseLoginPoll,
  parseLoginQr,
  parseLyrics,
  parsePlaylists,
  parseProfile,
  parseSidecarFailure,
  parseStream,
  parseTracks,
} from './types.ts';

export const QQ_PROVIDER_ID = 'qq';

const DOMAIN_PREFIX = 'qq:';
const DEFAULT_MIN_INTERVAL_MS = 250;
const PRE_AUTHENTICATED_KEY = 'pre-authenticated';
const PRE_AUTHENTICATED_TTL_MS = 60_000;

export interface QqAdapterOptions {
  transport?: QqTransport;
  fault?: ProviderFault;
  minIntervalMs?: number;
  now?: () => number;
  preAuthenticatedCredential?: Credential;
}

function faultFailure(fault: ProviderFault): ProviderFailure {
  switch (fault) {
    case 'rateLimited':
      return { kind: 'rateLimited', retryAfterMs: 1000, message: 'QQ 音乐请求过于频繁，请稍后再试' };
    case 'network':
      return { kind: 'network', message: '无法连接 QQ 音乐服务' };
    default: {
      const exhaustive: never = fault;
      return exhaustive;
    }
  }
}

function stripDomainPrefix(id: string): string {
  return id.startsWith(DOMAIN_PREFIX) ? id.slice(DOMAIN_PREFIX.length) : id;
}

export function createQqAdapter(options: QqAdapterOptions = {}): ProviderAdapter {
  const transport = options.transport ?? createLazySidecarTransport();
  const fault = options.fault;
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  const now = options.now ?? Date.now;
  const preAuthenticated = options.preAuthenticatedCredential;
  const boundAtByCredential = new Map<string, number>();
  let chain: Promise<void> = Promise.resolve();
  let lastStartedAt: number | null = null;

  function failIfFaulted(): void {
    if (fault !== undefined) {
      throw new ProviderError(faultFailure(fault));
    }
  }

  function recordBoundAt(credential: Credential): void {
    if (!boundAtByCredential.has(credential)) {
      boundAtByCredential.set(credential, now());
    }
  }

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = chain.then(async (): Promise<T> => {
      if (minIntervalMs > 0 && lastStartedAt !== null) {
        const waitMs = lastStartedAt + minIntervalMs - performance.now();
        if (waitMs > 0) {
          await delay(waitMs);
        }
      }
      lastStartedAt = performance.now();
      return task();
    });
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function requestBody(request: SidecarRequest, fallbackTrackId?: string): Promise<unknown> {
    return enqueue(async () => {
      let response: SidecarResponse;
      try {
        response = await transport.request(request);
      } catch (error) {
        if (isProviderError(error)) {
          throw error;
        }
        throw new ProviderError({ kind: 'network', message: 'QQ 侧车请求失败' });
      }
      if (response.status >= 200 && response.status < 300) {
        return response.body;
      }
      throw new ProviderError(parseSidecarFailure(response.body, fallbackTrackId));
    });
  }

  return {
    async createLoginQr() {
      failIfFaulted();
      if (preAuthenticated !== undefined) {
        return {
          key: PRE_AUTHENTICATED_KEY,
          qrImage: PRE_AUTHENTICATED_KEY,
          expiresAt: now() + PRE_AUTHENTICATED_TTL_MS,
        };
      }
      const body = await requestBody({ method: 'POST', path: '/login/qr' });
      return parseLoginQr(body);
    },

    async pollLoginQr(key: string): Promise<LoginPollResult> {
      failIfFaulted();
      if (preAuthenticated !== undefined) {
        if (key !== PRE_AUTHENTICATED_KEY) {
          return { status: 'expired' };
        }
        recordBoundAt(preAuthenticated);
        return { status: 'confirmed', credential: preAuthenticated };
      }
      const body = await requestBody({ method: 'GET', path: `/login/qr/${encodeURIComponent(key)}` });
      const result = parseLoginPoll(body);
      if (result.status === 'confirmed') {
        recordBoundAt(result.credential);
      }
      return result;
    },

    async getProfile(credential: Credential): Promise<Account> {
      failIfFaulted();
      const body = await requestBody({ method: 'POST', path: '/profile', body: { credential } });
      const profile = parseProfile(body);
      return {
        id: `${DOMAIN_PREFIX}${profile.remoteId}`,
        provider: QQ_PROVIDER_ID,
        nickname: profile.nickname,
        avatarUrl: profile.avatarUrl,
        vip: profile.vip,
        status: 'ok',
        boundAt: boundAtByCredential.get(credential) ?? now(),
      };
    },

    async listPlaylists(credential: Credential): Promise<Playlist[]> {
      failIfFaulted();
      const body = await requestBody({ method: 'POST', path: '/playlists', body: { credential } });
      const payload = parsePlaylists(body);
      return payload.playlists.map((playlist) => ({
        id: `${DOMAIN_PREFIX}${playlist.remoteId}`,
        provider: QQ_PROVIDER_ID,
        accountId: `${DOMAIN_PREFIX}${payload.accountRemoteId}`,
        remoteId: playlist.remoteId,
        name: playlist.name,
        coverUrl: playlist.coverUrl,
        trackCount: playlist.trackCount,
        enabled: true,
      }));
    },

    async getPlaylistTracks(credential: Credential, playlistId: string): Promise<Track[]> {
      failIfFaulted();
      const body = await requestBody({
        method: 'POST',
        path: '/playlist/tracks',
        body: { credential, playlistId: stripDomainPrefix(playlistId) },
      });
      return parseTracks(body).map((track) => ({
        id: `${DOMAIN_PREFIX}${track.remoteId}`,
        provider: QQ_PROVIDER_ID,
        remoteId: track.remoteId,
        name: track.name,
        artists: [...track.artists],
        album: track.album,
        coverUrl: track.coverUrl,
        durationMs: track.durationMs,
        playable: track.playable,
        playlistIds: [playlistId],
        order: track.order,
      }));
    },

    async getStreamUrl(credential: Credential, trackId: string, quality: Quality): Promise<StreamUrl> {
      failIfFaulted();
      const body = await requestBody(
        {
          method: 'POST',
          path: '/stream',
          body: { credential, trackId: stripDomainPrefix(trackId), quality },
        },
        trackId,
      );
      return parseStream(body);
    },

    async getLyrics(credential: Credential, trackId: string): Promise<Lyrics> {
      failIfFaulted();
      const body = await requestBody(
        {
          method: 'POST',
          path: '/lyrics',
          body: { credential, trackId: stripDomainPrefix(trackId) },
        },
        trackId,
      );
      return parseLyrics(body);
    },
  };
}
