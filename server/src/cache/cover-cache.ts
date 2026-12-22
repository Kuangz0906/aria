import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  unlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';

export type CoverCacheSize = 's' | 'l';

export interface CoverCacheAddress {
  url: string;
  size: CoverCacheSize;
}

export interface CachedCover {
  body: Uint8Array;
  contentType: string;
}

export interface CoverCacheStats {
  entries: number;
  bytes: number;
  maxBytes: number;
}

export interface CoverDiskCache {
  get(address: CoverCacheAddress): Promise<CachedCover | null>;
  put(address: CoverCacheAddress, cover: CachedCover): Promise<boolean>;
  stats(): CoverCacheStats;
}

export interface OpenCoverCacheOptions {
  dir: string;
  maxBytes?: number;
}

export const DEFAULT_COVER_CACHE_MAX_BYTES = 500 * 1024 * 1024;

const METADATA_VERSION = 1;

interface CoverMetadata {
  version: 1;
  contentType: string;
  bytes: number;
}

interface CacheRecord {
  contentType: string;
  bodyBytes: number;
  metadataBytes: number;
  totalBytes: number;
}

interface ScanRecord extends CacheRecord {
  name: string;
  lastUsed: number;
}

export function resolveCoverCacheDir(dataDir: string): string {
  return join(dataDir, 'cache', 'covers');
}

export function parseCoverCacheMaxBytes(raw: string | undefined): number {
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return DEFAULT_COVER_CACHE_MAX_BYTES;
  const parsed = Number(raw.trim());
  return Number.isSafeInteger(parsed) ? parsed : DEFAULT_COVER_CACHE_MAX_BYTES;
}

function cacheName(address: CoverCacheAddress): string {
  return createHash('sha256')
    .update(address.size)
    .update('\0')
    .update(address.url)
    .digest('hex');
}

function dataPath(dir: string, name: string): string {
  return join(dir, `${name}.bin`);
}

function metadataPath(dir: string, name: string): string {
  return join(dir, `${name}.json`);
}

async function removeIfPresent(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function removeEntryFiles(dir: string, name: string, strict: boolean): Promise<void> {
  for (const path of [dataPath(dir, name), metadataPath(dir, name)]) {
    try {
      await removeIfPresent(path);
    } catch (error) {
      if (strict) throw error;
    }
  }
}

function parseMetadata(raw: string, bodyBytes: number): CoverMetadata | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const metadata = value as Partial<CoverMetadata>;
  if (metadata.version !== METADATA_VERSION) return null;
  if (typeof metadata.contentType !== 'string' || metadata.contentType.length === 0) return null;
  if (!Number.isSafeInteger(metadata.bytes) || metadata.bytes !== bodyBytes) return null;
  return {
    version: METADATA_VERSION,
    contentType: metadata.contentType,
    bytes: metadata.bytes,
  };
}

async function scanDirectory(
  dir: string,
  maxBytes: number,
): Promise<{ records: ScanRecord[]; totalBytes: number }> {
  const groups = new Map<string, { data: boolean; metadata: boolean }>();
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (entry.name.startsWith('.tmp-')) {
      await removeIfPresent(join(dir, entry.name));
      continue;
    }
    const match = /^([0-9a-f]{64})\.(bin|json)$/.exec(entry.name);
    if (match === null) continue;
    const name = match[1];
    const group = groups.get(name) ?? { data: false, metadata: false };
    if (match[2] === 'bin') group.data = true;
    else group.metadata = true;
    groups.set(name, group);
  }

  const records: ScanRecord[] = [];
  let totalBytes = 0;
  for (const [name, group] of groups) {
    if (!group.data || !group.metadata) {
      await removeEntryFiles(dir, name, false);
      continue;
    }
    try {
      const bodyPath = dataPath(dir, name);
      const metaPath = metadataPath(dir, name);
      const [bodyStat, metaStat, rawMetadata] = await Promise.all([
        stat(bodyPath),
        stat(metaPath),
        readFile(metaPath, 'utf8'),
      ]);
      const metadata = parseMetadata(rawMetadata, bodyStat.size);
      if (metadata === null) {
        await removeEntryFiles(dir, name, false);
        continue;
      }
      const record: ScanRecord = {
        name,
        contentType: metadata.contentType,
        bodyBytes: bodyStat.size,
        metadataBytes: metaStat.size,
        totalBytes: bodyStat.size + metaStat.size,
        lastUsed: bodyStat.mtimeMs,
      };
      records.push(record);
      totalBytes += record.totalBytes;
    } catch {
      await removeEntryFiles(dir, name, false);
    }
  }

  records.sort((left, right) => left.lastUsed - right.lastUsed || left.name.localeCompare(right.name));
  while (records.length > 0 && totalBytes > maxBytes) {
    const oldest = records.shift();
    if (oldest === undefined) break;
    await removeEntryFiles(dir, oldest.name, false);
    totalBytes -= oldest.totalBytes;
  }
  return { records, totalBytes };
}

function disabledCache(): CoverDiskCache {
  return {
    async get() {
      return null;
    },
    async put() {
      return false;
    },
    stats() {
      return { entries: 0, bytes: 0, maxBytes: 0 };
    },
  };
}

export async function openCoverCache(options: OpenCoverCacheOptions): Promise<CoverDiskCache> {
  const maxBytes =
    options.maxBytes !== undefined &&
    Number.isFinite(options.maxBytes) &&
    options.maxBytes >= 0
      ? Math.floor(options.maxBytes)
      : DEFAULT_COVER_CACHE_MAX_BYTES;
  if (maxBytes === 0) return disabledCache();

  const { dir } = options;
  await mkdir(dir, { recursive: true });
  const scanned = await scanDirectory(dir, maxBytes);
  const records = new Map<string, CacheRecord>();
  let totalBytes = scanned.totalBytes;
  for (const record of scanned.records) {
    records.set(record.name, {
      contentType: record.contentType,
      bodyBytes: record.bodyBytes,
      metadataBytes: record.metadataBytes,
      totalBytes: record.totalBytes,
    });
  }

  let queue = Promise.resolve();
  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(operation, operation);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  function evict(name: string): CacheRecord | undefined {
    const record = records.get(name);
    if (record === undefined) return undefined;
    records.delete(name);
    totalBytes -= record.totalBytes;
    return record;
  }

  return {
    get(address) {
      const name = cacheName(address);
      return enqueue(async () => {
        const record = records.get(name);
        if (record === undefined) return null;
        try {
          const file = await readFile(dataPath(dir, name));
          if (file.byteLength !== record.bodyBytes) throw new Error('cover cache entry is truncated');
          records.delete(name);
          records.set(name, record);
          const now = new Date();
          await utimes(dataPath(dir, name), now, now).catch(() => undefined);
          return { body: Uint8Array.from(file), contentType: record.contentType };
        } catch {
          evict(name);
          await removeEntryFiles(dir, name, false);
          return null;
        }
      });
    },

    put(address, cover) {
      const name = cacheName(address);
      return enqueue(async () => {
        const metadata: CoverMetadata = {
          version: METADATA_VERSION,
          contentType: cover.contentType,
          bytes: cover.body.byteLength,
        };
        const metadataBytes = Buffer.from(JSON.stringify(metadata));
        const entryBytes = cover.body.byteLength + metadataBytes.byteLength;
        if (entryBytes > maxBytes) return false;

        const existing = records.get(name);
        const existingBytes = existing?.totalBytes ?? 0;
        const victims: string[] = [];
        let projectedBytes = totalBytes - existingBytes + entryBytes;
        for (const candidate of records.keys()) {
          if (projectedBytes <= maxBytes) break;
          if (candidate === name) continue;
          const candidateRecord = records.get(candidate);
          if (candidateRecord === undefined) continue;
          victims.push(candidate);
          projectedBytes -= candidateRecord.totalBytes;
        }
        if (projectedBytes > maxBytes) return false;

        const token = randomUUID();
        const dataTemp = join(dir, `.tmp-${name}-${token}.bin`);
        const metaTemp = join(dir, `.tmp-${name}-${token}.json`);
        try {
          await writeFile(dataTemp, cover.body);
          await writeFile(metaTemp, metadataBytes);
          if (existing !== undefined) await removeEntryFiles(dir, name, true);
          evict(name);
          for (const victim of victims) {
            await removeEntryFiles(dir, victim, true);
            evict(victim);
          }
          await rename(dataTemp, dataPath(dir, name));
          await rename(metaTemp, metadataPath(dir, name));
        } catch (error) {
          await Promise.all([
            removeEntryFiles(dir, name, false),
            removeIfPresent(dataTemp).catch(() => undefined),
            removeIfPresent(metaTemp).catch(() => undefined),
          ]);
          throw error;
        }

        records.set(name, {
          contentType: cover.contentType,
          bodyBytes: cover.body.byteLength,
          metadataBytes: metadataBytes.byteLength,
          totalBytes: entryBytes,
        });
        totalBytes += entryBytes;
        return true;
      });
    },

    stats() {
      return { entries: records.size, bytes: totalBytes, maxBytes };
    },
  };
}
