import type { Account, Lyrics, Playlist, Quality, ResolvedQuality, Track } from '../../../shared/src/index.ts';

export type Credential = string & { readonly __brand: 'Credential' };

export function isCredential(input: string): input is Credential {
  return input.length > 0;
}

export function parseCredential(input: unknown): Credential {
  if (typeof input !== 'string' || !isCredential(input)) {
    throw new Error('Invalid credential');
  }
  return input;
}

export type ProviderFault = 'rateLimited' | 'network';

export type ProviderFailure =
  | { kind: 'notLoggedIn'; message: string }
  | { kind: 'unplayable'; trackId: string; message: string }
  | { kind: 'rateLimited'; retryAfterMs: number | null; message: string }
  | { kind: 'network'; message: string };

export class ProviderError extends Error {
  readonly failure: ProviderFailure;

  constructor(failure: ProviderFailure) {
    super(failure.message);
    this.name = 'ProviderError';
    this.failure = failure;
  }
}

export function isProviderError(error: unknown): error is ProviderError {
  return error instanceof ProviderError;
}

export type LoginPollResult =
  | { status: 'waiting' | 'scanned' | 'expired' | 'failed' }
  | { status: 'confirmed'; credential: Credential };

export type StreamUrl = { url: string; expiresAt: number; quality: ResolvedQuality };

export interface ProviderAdapter {
  createLoginQr(): Promise<{ key: string; qrImage: string; expiresAt: number }>;
  pollLoginQr(key: string): Promise<LoginPollResult>;
  getProfile(credential: Credential): Promise<Account>;
  listPlaylists(credential: Credential): Promise<Playlist[]>;
  getPlaylistTracks(credential: Credential, playlistId: string): Promise<Track[]>;
  getStreamUrl(credential: Credential, trackId: string, quality: Quality): Promise<StreamUrl>;
  getLyrics(credential: Credential, trackId: string): Promise<Lyrics>;
}
