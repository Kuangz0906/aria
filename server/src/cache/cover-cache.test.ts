import { mkdtemp, mkdir, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_COVER_CACHE_MAX_BYTES,
  openCoverCache,
  parseCoverCacheMaxBytes,
} from './cover-cache.ts';

const directories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'mfr-cover-cache-'));
  directories.push(dir);
  return dir;
}

async function directoryBytes(dir: string): Promise<number> {
  let bytes = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    bytes += (await stat(join(dir, entry.name))).size;
  }
  return bytes;
}

function address(url = 'https://example.com/a.jpg', size: 's' | 'l' = 's') {
  return { url, size };
}

function cover(text: string, contentType = 'image/jpeg') {
  return { body: Buffer.from(text), contentType };
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('parseCoverCacheMaxBytes', () => {
  it('accepts non-negative decimal byte limits including zero', () => {
    expect(parseCoverCacheMaxBytes(undefined)).toBe(DEFAULT_COVER_CACHE_MAX_BYTES);
    expect(parseCoverCacheMaxBytes('0')).toBe(0);
    expect(parseCoverCacheMaxBytes('52428800')).toBe(52_428_800);
  });

  it('falls back to 500 MiB for invalid limits', () => {
    for (const raw of ['', '-1', '1.5', '50MB', '999999999999999999999999']) {
      expect(parseCoverCacheMaxBytes(raw)).toBe(DEFAULT_COVER_CACHE_MAX_BYTES);
    }
  });
});

describe('openCoverCache', () => {
  it('writes and returns image bytes with their content type', async () => {
    const dir = await temporaryDirectory();
    const cache = await openCoverCache({ dir });
    const item = address();

    expect(await cache.get(item)).toBeNull();
    expect(await cache.put(item, cover('cover-a', 'image/webp'))).toBe(true);

    expect(await cache.get(item)).toEqual({
      body: new Uint8Array(Buffer.from('cover-a')),
      contentType: 'image/webp',
    });
    const stats = cache.stats();
    expect(stats.entries).toBe(1);
    expect(stats.bytes).toBe(await directoryBytes(dir));
    expect(stats.maxBytes).toBe(DEFAULT_COVER_CACHE_MAX_BYTES);
  });

  it('keeps URL and size variants in separate entries', async () => {
    const cache = await openCoverCache({ dir: await temporaryDirectory() });
    const entries = [
      { address: address('https://example.com/a.jpg', 's'), body: 'small-a' },
      { address: address('https://example.com/a.jpg', 'l'), body: 'large-a' },
      { address: address('https://example.com/b.jpg', 's'), body: 'small-b' },
    ];
    for (const entry of entries) await cache.put(entry.address, cover(entry.body));
    for (const entry of entries) {
      expect(Buffer.from((await cache.get(entry.address))?.body ?? []).toString()).toBe(entry.body);
    }
    expect(cache.stats().entries).toBe(3);
  });

  it('restores entries after the cache is reopened', async () => {
    const dir = await temporaryDirectory();
    const first = await openCoverCache({ dir });
    await first.put(address(), cover('persisted', 'image/png'));

    const second = await openCoverCache({ dir });
    expect(await second.get(address())).toEqual({
      body: new Uint8Array(Buffer.from('persisted')),
      contentType: 'image/png',
    });
  });

  it('evicts the least recently used entry and retains a recently read one', async () => {
    const dir = await temporaryDirectory();
    const cache = await openCoverCache({ dir, maxBytes: 450 });
    const a = address('https://example.com/a.jpg');
    const b = address('https://example.com/b.jpg');
    const c = address('https://example.com/c.jpg');
    await cache.put(a, cover('a'.repeat(100)));
    await cache.put(b, cover('b'.repeat(100)));
    expect(await cache.get(a)).not.toBeNull();

    await cache.put(c, cover('c'.repeat(100)));

    expect(await cache.get(a)).not.toBeNull();
    expect(await cache.get(b)).toBeNull();
    expect(await cache.get(c)).not.toBeNull();
    expect(cache.stats().entries).toBe(2);
    expect(cache.stats().bytes).toBeLessThanOrEqual(450);
  });

  it('preserves recent-use order across a restart', async () => {
    const dir = await temporaryDirectory();
    const first = await openCoverCache({ dir, maxBytes: 450 });
    const a = address('https://example.com/a.jpg');
    const b = address('https://example.com/b.jpg');
    const c = address('https://example.com/c.jpg');
    await first.put(a, cover('a'.repeat(100)));
    await first.put(b, cover('b'.repeat(100)));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await first.get(a);

    const second = await openCoverCache({ dir, maxBytes: 450 });
    await second.put(c, cover('c'.repeat(100)));

    expect(await second.get(a)).not.toBeNull();
    expect(await second.get(b)).toBeNull();
  });

  it('replaces an existing key without growing the entry count', async () => {
    const dir = await temporaryDirectory();
    const cache = await openCoverCache({ dir });
    const item = address();
    await cache.put(item, cover('old-cover'));
    expect(await cache.put(item, cover('new-cover', 'image/png'))).toBe(true);

    expect(cache.stats().entries).toBe(1);
    expect(await cache.get(item)).toEqual({
      body: new Uint8Array(Buffer.from('new-cover')),
      contentType: 'image/png',
    });
    expect(cache.stats().bytes).toBe(await directoryBytes(dir));
  });

  it('does not store an entry that cannot fit inside the cap', async () => {
    const dir = await temporaryDirectory();
    const cache = await openCoverCache({ dir, maxBytes: 150 });
    const item = cover('x'.repeat(140));

    expect(await cache.put(address(), item)).toBe(false);
    expect(cache.stats()).toEqual({ entries: 0, bytes: 0, maxBytes: 150 });
    expect(await readdir(dir)).toEqual([]);
  });

  it('cleans truncated pairs, corrupt metadata, orphan files and temporary files on open', async () => {
    const dir = await temporaryDirectory();
    const valid = await openCoverCache({ dir });
    await valid.put(address(), cover('valid'));
    const names = await readdir(dir);
    const dataName = names.find((name) => name.endsWith('.bin'));
    const metadataName = names.find((name) => name.endsWith('.json'));
    expect(dataName).toBeDefined();
    expect(metadataName).toBeDefined();

    await writeFile(join(dir, `${'a'.repeat(64)}.bin`), 'orphan');
    await writeFile(join(dir, `${'b'.repeat(64)}.json`), 'not-json');
    await writeFile(join(dir, '.tmp-leftover.bin'), 'partial');
    await writeFile(join(dir, metadataName!), '{"version":1,"contentType":"image/jpeg","bytes":999}');

    const reopened = await openCoverCache({ dir });

    expect(reopened.stats().entries).toBe(0);
    expect(await readdir(dir)).toEqual([]);
  });

  it('removes a damaged entry when its image disappears after open', async () => {
    const dir = await temporaryDirectory();
    const cache = await openCoverCache({ dir });
    await cache.put(address(), cover('valid'));
    const dataName = (await readdir(dir)).find((name) => name.endsWith('.bin'));
    expect(dataName).toBeDefined();
    await unlink(join(dir, dataName!));

    expect(await cache.get(address())).toBeNull();
    expect(cache.stats().entries).toBe(0);
  });

  it('serializes concurrent writes and keeps the directory within the cap', async () => {
    const dir = await temporaryDirectory();
    const maxBytes = 500;
    const cache = await openCoverCache({ dir, maxBytes });
    await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        cache.put(address(`https://example.com/${index}.jpg`), cover(String(index).repeat(100))),
      ),
    );

    const stats = cache.stats();
    expect(stats.entries).toBe(3);
    expect(stats.bytes).toBeLessThanOrEqual(maxBytes);
    expect(await directoryBytes(dir)).toBe(stats.bytes);
    expect(await cache.get(address('https://example.com/7.jpg'))).not.toBeNull();
  });

  it('does not create or delete files when disabled with a zero cap', async () => {
    const dir = await temporaryDirectory();
    const markerDir = join(dir, 'cache', 'covers');
    await mkdir(markerDir, { recursive: true });
    await writeFile(join(markerDir, 'keep.txt'), 'keep');

    const cache = await openCoverCache({ dir: markerDir, maxBytes: 0 });

    expect(await cache.put(address(), cover('ignored'))).toBe(false);
    expect(await cache.get(address())).toBeNull();
    expect(cache.stats()).toEqual({ entries: 0, bytes: 0, maxBytes: 0 });
    expect(await readdir(markerDir)).toEqual(['keep.txt']);
  });
});
