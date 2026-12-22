import type { Quality, ResolvedQuality } from '../../../shared/src/domain.ts';

export interface StreamInfo {
  url: string;
  expiresAt: number;
  quality: ResolvedQuality;
}

export type StreamFailureReason = 'unplayable' | 'unauthorized' | 'network' | 'other';

export type StreamResult =
  | { ok: true; stream: StreamInfo }
  | { ok: false; reason: StreamFailureReason; message: string | null };

const REQUEST_TIMEOUT_MS = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isResolvedQuality(value: unknown): value is ResolvedQuality {
  return value === 'standard' || value === 'high' || value === 'lossless' || value === 'hires';
}

function parseStream(value: unknown): StreamInfo | null {
  if (!isRecord(value)) return null;
  const { url, expiresAt, quality } = value;
  if (typeof url !== 'string' || url.length === 0) return null;
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
  if (!isResolvedQuality(quality)) return null;
  return { url, expiresAt, quality };
}

function readErrorMessage(value: unknown): string | null {
  if (!isRecord(value)) return null;
  if (!('error' in value)) return null;
  const error = value.error;
  if (!isRecord(error)) return null;
  return typeof error.message === 'string' && error.message.length > 0 ? error.message : null;
}

function readErrorKind(value: unknown): string | null {
  if (!isRecord(value)) return null;
  if (!('error' in value)) return null;
  const error = value.error;
  if (!isRecord(error)) return null;
  return typeof error.kind === 'string' ? error.kind : null;
}

async function readJson(res: Response): Promise<unknown> {
  try {
    const body: unknown = await res.json();
    return body;
  } catch {
    return null;
  }
}

export async function requestStream(
  trackId: string,
  quality: Quality = 'auto',
  signal?: AbortSignal,
): Promise<StreamResult> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const requestSignal = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
  try {
    const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: quality === 'auto' ? '{}' : JSON.stringify({ quality }),
      signal: requestSignal,
    });
    const body = await readJson(res);
    if (res.status === 200) {
      const stream = parseStream(body);
      if (stream === null) return { ok: false, reason: 'other', message: null };
      return { ok: true, stream };
    }
    const message = readErrorMessage(body);
    if (res.status === 422 && readErrorKind(body) === 'unplayable') {
      return { ok: false, reason: 'unplayable', message };
    }
    if (res.status === 401) {
      return { ok: false, reason: 'unauthorized', message };
    }
    return { ok: false, reason: 'other', message };
  } catch {
    return { ok: false, reason: 'network', message: null };
  }
}
