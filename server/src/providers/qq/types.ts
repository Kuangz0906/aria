import type { Lyrics, Quality, ResolvedQuality } from '../../../../shared/src/index.ts';
import type { LoginPollResult, ProviderFailure, StreamUrl } from '../types.ts';
import { isCredential, ProviderError } from '../types.ts';

export type SidecarRequest = { method: 'GET' | 'POST'; path: string; body?: unknown };

export type SidecarResponse = { status: number; body: unknown };

export interface QqTransport {
  request(request: SidecarRequest): Promise<SidecarResponse>;
}

export interface SidecarLoginQr {
  key: string;
  qrImage: string;
  expiresAt: number;
}

export interface SidecarProfile {
  remoteId: string;
  nickname: string;
  avatarUrl: string;
  vip: boolean;
}

export interface SidecarPlaylist {
  remoteId: string;
  name: string;
  coverUrl: string;
  trackCount: number;
}

export interface SidecarPlaylists {
  accountRemoteId: string;
  playlists: SidecarPlaylist[];
}

export interface SidecarTrack {
  remoteId: string;
  name: string;
  artists: string[];
  album: string;
  coverUrl: string;
  durationMs: number;
  playable: boolean;
  order: number;
}

type SidecarFailureKind = 'notLoggedIn' | 'unplayable' | 'rateLimited' | 'network';

const INVALID_RESPONSE_MESSAGE = 'QQ 侧车响应格式无效';
const ABNORMAL_RESPONSE_MESSAGE = 'QQ 侧车返回异常响应';
const DOMAIN_PREFIX = 'qq:';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidFormat(): ProviderError {
  return new ProviderError({ kind: 'network', message: INVALID_RESPONSE_MESSAGE });
}

function readRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw invalidFormat();
  }
  return value;
}

function readString(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  if (typeof value !== 'string') {
    throw invalidFormat();
  }
  return value;
}

function readNonEmptyString(record: Record<string, unknown>, field: string): string {
  const value = readString(record, field);
  if (value.length === 0) {
    throw invalidFormat();
  }
  return value;
}

function readNumber(record: Record<string, unknown>, field: string): number {
  const value = record[field];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw invalidFormat();
  }
  return value;
}

function readBoolean(record: Record<string, unknown>, field: string): boolean {
  const value = record[field];
  if (typeof value !== 'boolean') {
    throw invalidFormat();
  }
  return value;
}

function readArray(record: Record<string, unknown>, field: string): unknown[] {
  const value = record[field];
  if (!Array.isArray(value)) {
    throw invalidFormat();
  }
  return value;
}

function readStringArray(record: Record<string, unknown>, field: string): string[] {
  return readArray(record, field).map((item) => {
    if (typeof item !== 'string') {
      throw invalidFormat();
    }
    return item;
  });
}

export function parseLoginQr(body: unknown): SidecarLoginQr {
  const record = readRecord(body);
  return {
    key: readNonEmptyString(record, 'key'),
    qrImage: readNonEmptyString(record, 'qrImage'),
    expiresAt: readNumber(record, 'expiresAt'),
  };
}

export function parseLoginPoll(body: unknown): LoginPollResult {
  const record = readRecord(body);
  const status = readString(record, 'status');
  switch (status) {
    case 'waiting':
    case 'scanned':
    case 'expired':
    case 'failed':
      return { status };
    case 'confirmed': {
      const credential = readString(record, 'credential');
      if (!isCredential(credential)) {
        throw invalidFormat();
      }
      return { status: 'confirmed', credential };
    }
    default:
      throw invalidFormat();
  }
}

export function parseProfile(body: unknown): SidecarProfile {
  const record = readRecord(body);
  return {
    remoteId: readNonEmptyString(record, 'remoteId'),
    nickname: readString(record, 'nickname'),
    avatarUrl: readString(record, 'avatarUrl'),
    vip: readBoolean(record, 'vip'),
  };
}

function parsePlaylist(record: Record<string, unknown>): SidecarPlaylist {
  return {
    remoteId: readNonEmptyString(record, 'remoteId'),
    name: readString(record, 'name'),
    coverUrl: readString(record, 'coverUrl'),
    trackCount: readNumber(record, 'trackCount'),
  };
}

export function parsePlaylists(body: unknown): SidecarPlaylists {
  const record = readRecord(body);
  const playlists = readArray(record, 'playlists').map((item) => parsePlaylist(readRecord(item)));
  return {
    accountRemoteId: readNonEmptyString(record, 'accountRemoteId'),
    playlists,
  };
}

function parseTrack(record: Record<string, unknown>): SidecarTrack {
  return {
    remoteId: readNonEmptyString(record, 'remoteId'),
    name: readString(record, 'name'),
    artists: readStringArray(record, 'artists'),
    album: readString(record, 'album'),
    coverUrl: readString(record, 'coverUrl'),
    durationMs: readNumber(record, 'durationMs'),
    playable: readBoolean(record, 'playable'),
    order: readNumber(record, 'order'),
  };
}

export function parseTracks(body: unknown): SidecarTrack[] {
  const record = readRecord(body);
  return readArray(record, 'tracks').map((item) => parseTrack(readRecord(item)));
}

function parseQuality(value: string): Quality {
  switch (value) {
    case 'auto':
    case 'standard':
    case 'high':
    case 'lossless':
    case 'hires':
      return value;
    default:
      throw invalidFormat();
  }
}

function resolveStreamQuality(quality: Quality): ResolvedQuality {
  switch (quality) {
    case 'auto':
    case 'hires':
      throw invalidFormat();
    case 'standard':
    case 'high':
    case 'lossless':
      return quality;
    default: {
      const exhaustive: never = quality;
      return exhaustive;
    }
  }
}

export function parseStream(body: unknown): StreamUrl {
  const record = readRecord(body);
  const quality = resolveStreamQuality(parseQuality(readString(record, 'quality')));
  return {
    url: readNonEmptyString(record, 'url'),
    expiresAt: readNumber(record, 'expiresAt'),
    quality,
  };
}

function readTranslation(record: Record<string, unknown>): string | null {
  const value = record['translation'];
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === 'string') {
    return value;
  }
  throw invalidFormat();
}

export function parseLyrics(body: unknown): Lyrics {
  const record = readRecord(body);
  const kind = readString(record, 'kind');
  switch (kind) {
    case 'none':
      return { kind: 'none' };
    case 'lyrics':
      return {
        kind: 'lyrics',
        lrc: readString(record, 'lrc'),
        translation: readTranslation(record),
      };
    default:
      throw invalidFormat();
  }
}

function toFailureKind(value: string): SidecarFailureKind | null {
  switch (value) {
    case 'notLoggedIn':
    case 'unplayable':
    case 'rateLimited':
    case 'network':
      return value;
    default:
      return null;
  }
}

function withDomainPrefix(trackId: string): string {
  return trackId.startsWith(DOMAIN_PREFIX) ? trackId : `${DOMAIN_PREFIX}${trackId}`;
}

function resolveFailureTrackId(raw: unknown, fallbackTrackId: string | undefined): string | null {
  if (typeof raw === 'string' && raw.length > 0) {
    return withDomainPrefix(raw);
  }
  if (fallbackTrackId !== undefined && fallbackTrackId.length > 0) {
    return withDomainPrefix(fallbackTrackId);
  }
  return null;
}

function readRetryAfterMs(value: unknown): number | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return undefined;
}

export function parseSidecarFailure(body: unknown, fallbackTrackId: string | undefined): ProviderFailure {
  const abnormal: ProviderFailure = { kind: 'network', message: ABNORMAL_RESPONSE_MESSAGE };
  if (!isRecord(body)) {
    return abnormal;
  }
  const error = body['error'];
  if (!isRecord(error)) {
    return abnormal;
  }
  const rawKind = error['kind'];
  const message = error['message'];
  if (typeof rawKind !== 'string' || typeof message !== 'string') {
    return abnormal;
  }
  const kind = toFailureKind(rawKind);
  if (kind === null) {
    return abnormal;
  }
  switch (kind) {
    case 'notLoggedIn':
      return { kind: 'notLoggedIn', message };
    case 'unplayable': {
      const trackId = resolveFailureTrackId(error['trackId'], fallbackTrackId);
      if (trackId === null) {
        return abnormal;
      }
      return { kind: 'unplayable', trackId, message };
    }
    case 'rateLimited': {
      const retryAfterMs = readRetryAfterMs(error['retryAfterMs']);
      if (retryAfterMs === undefined) {
        return abnormal;
      }
      return { kind: 'rateLimited', retryAfterMs, message };
    }
    case 'network':
      return { kind: 'network', message };
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}
