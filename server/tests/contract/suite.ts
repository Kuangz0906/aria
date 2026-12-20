import { describe, expect, it } from 'vitest';
import type { Track } from '../../../shared/src/index.ts';
import type { Credential, ProviderAdapter, ProviderFailure, ProviderFault } from '../../src/providers/types.ts';
import { isProviderError, parseCredential } from '../../src/providers/types.ts';

async function awaitLogin(adapter: ProviderAdapter, key: string): Promise<Credential> {
  let result = await adapter.pollLoginQr(key);
  for (let attempt = 1; result.status !== 'confirmed' && attempt < 5; attempt += 1) {
    result = await adapter.pollLoginQr(key);
  }
  if (result.status !== 'confirmed') {
    throw new Error('login did not confirm within 5 polls');
  }
  return result.credential;
}

async function login(adapter: ProviderAdapter): Promise<Credential> {
  const qr = await adapter.createLoginQr();
  return awaitLogin(adapter, qr.key);
}

async function collectTracks(adapter: ProviderAdapter, credential: Credential): Promise<Track[]> {
  const playlists = await adapter.listPlaylists(credential);
  const tracks: Track[] = [];
  for (const playlist of playlists) {
    const playlistTracks = await adapter.getPlaylistTracks(credential, playlist.id);
    tracks.push(...playlistTracks);
  }
  return tracks;
}

function findPlayableTrack(tracks: Track[]): Track {
  const track = tracks.find((candidate) => candidate.playable);
  if (track === undefined) {
    throw new Error('catalog has no playable track');
  }
  return track;
}

async function expectFailure(action: Promise<unknown>, kind: ProviderFailure['kind']): Promise<ProviderFailure> {
  try {
    await action;
  } catch (error) {
    expect(isProviderError(error)).toBe(true);
    if (!isProviderError(error)) {
      throw error;
    }
    expect(error.failure.kind).toBe(kind);
    return error.failure;
  }
  throw new Error(`expected ${kind} ProviderError, but the call resolved`);
}

export function defineProviderContract(
  subject: string,
  createAdapter: (options?: { fault?: ProviderFault }) => ProviderAdapter,
): void {
  describe(`${subject} provider contract`, () => {
    it('completes QR login and returns a credential', async () => {
      const adapter = createAdapter();
      const qr = await adapter.createLoginQr();
      expect(qr.key.length).toBeGreaterThan(0);
      expect(qr.qrImage.length).toBeGreaterThan(0);
      expect(qr.expiresAt).toBeGreaterThan(Date.now());
      const unknown = await adapter.pollLoginQr('contract-unknown-login-key');
      expect(unknown.status).not.toBe('confirmed');
      const credential = await awaitLogin(adapter, qr.key);
      expect(credential.length).toBeGreaterThan(0);
    });

    it('getProfile returns the bound account', async () => {
      const adapter = createAdapter();
      const credential = await login(adapter);
      const account = await adapter.getProfile(credential);
      expect(account.id.length).toBeGreaterThan(0);
      expect(['qq', 'netease']).toContain(account.provider);
      expect(account.status).toBe('ok');
      expect(account.boundAt).toBeLessThanOrEqual(Date.now());
    });

    it('listPlaylists returns playlists linked to the account', async () => {
      const adapter = createAdapter();
      const credential = await login(adapter);
      const account = await adapter.getProfile(credential);
      const playlists = await adapter.listPlaylists(credential);
      expect(playlists.length).toBeGreaterThan(0);
      for (const playlist of playlists) {
        expect(playlist.id).toBe(`${playlist.provider}:${playlist.remoteId}`);
        expect(playlist.provider).toBe(account.provider);
        expect(playlist.accountId).toBe(account.id);
      }
    });

    it('getPlaylistTracks returns tracks carrying their playlist id', async () => {
      const adapter = createAdapter();
      const credential = await login(adapter);
      const playlists = await adapter.listPlaylists(credential);
      let seen = 0;
      for (const playlist of playlists) {
        const tracks = await adapter.getPlaylistTracks(credential, playlist.id);
        for (const track of tracks) {
          expect(track.id).toBe(`${track.provider}:${track.remoteId}`);
          expect(track.provider).toBe(playlist.provider);
          expect(track.playlistIds).toContain(playlist.id);
          expect(track.artists.length).toBeGreaterThan(0);
          seen += 1;
        }
      }
      expect(seen).toBeGreaterThan(0);
    });

    it('getStreamUrl returns a stream for auto and explicit quality', async () => {
      const adapter = createAdapter();
      const credential = await login(adapter);
      const track = findPlayableTrack(await collectTracks(adapter, credential));
      const automatic = await adapter.getStreamUrl(credential, track.id, 'auto');
      expect(automatic.url.length).toBeGreaterThan(0);
      expect(automatic.expiresAt).toBeGreaterThan(Date.now());
      expect(automatic.quality).not.toBe('auto');
      const explicit = await adapter.getStreamUrl(credential, track.id, 'high');
      expect(explicit.url.length).toBeGreaterThan(0);
      expect(explicit.expiresAt).toBeGreaterThan(Date.now());
      expect(explicit.quality).toBe('high');
    });

    it('getLyrics returns lyrics or none', async () => {
      const adapter = createAdapter();
      const credential = await login(adapter);
      const track = findPlayableTrack(await collectTracks(adapter, credential));
      const lyrics = await adapter.getLyrics(credential, track.id);
      switch (lyrics.kind) {
        case 'lyrics':
          expect(lyrics.lrc.length).toBeGreaterThan(0);
          break;
        case 'none':
          break;
        default: {
          const exhaustive: never = lyrics;
          throw new Error(`${subject}: unexpected lyrics kind ${String(exhaustive)}`);
        }
      }
    });

    it('rejects an unissued credential with notLoggedIn', async () => {
      const adapter = createAdapter();
      const credential = parseCredential('contract:never-issued');
      await expectFailure(adapter.getProfile(credential), 'notLoggedIn');
      await expectFailure(adapter.listPlaylists(credential), 'notLoggedIn');
      await expectFailure(adapter.getPlaylistTracks(credential, 'contract:playlist'), 'notLoggedIn');
      await expectFailure(adapter.getStreamUrl(credential, 'contract:track', 'high'), 'notLoggedIn');
      await expectFailure(adapter.getLyrics(credential, 'contract:track'), 'notLoggedIn');
    });

    it('rejects getStreamUrl for a track marked unplayable', async () => {
      const adapter = createAdapter();
      const credential = await login(adapter);
      const tracks = await collectTracks(adapter, credential);
      const unplayable = tracks.find((track) => !track.playable);
      if (unplayable === undefined) {
        throw new Error(`${subject}: catalog has no unplayable track`);
      }
      const failure = await expectFailure(adapter.getStreamUrl(credential, unplayable.id, 'high'), 'unplayable');
      if (failure.kind !== 'unplayable') {
        throw new Error(`${subject}: expected unplayable failure`);
      }
      expect(failure.trackId).toBe(unplayable.id);
    });

    it('surfaces rateLimited failures from the rateLimited fault', async () => {
      const adapter = createAdapter({ fault: 'rateLimited' });
      const failure = await expectFailure(
        adapter.getProfile(parseCredential('contract:rate-limited')),
        'rateLimited',
      );
      if (failure.kind !== 'rateLimited') {
        throw new Error(`${subject}: expected rateLimited failure`);
      }
      const retryAfterMs: number | null = failure.retryAfterMs;
      expect(retryAfterMs === null || typeof retryAfterMs === 'number').toBe(true);
    });

    it('surfaces network failures from the network fault', async () => {
      const adapter = createAdapter({ fault: 'network' });
      await expectFailure(adapter.getProfile(parseCredential('contract:network')), 'network');
    });
  });
}
