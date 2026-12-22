import { Hono } from 'hono';
import type { CoverCacheAddress, CoverDiskCache } from '../cache/cover-cache.ts';

const TIMEOUT_MS = 8_000;

interface CoverError {
  error: { kind: string; message: string };
}

export interface CoverRouteOptions {
  cache?: CoverDiskCache;
  allowLoopback?: boolean;
  fetch?: typeof fetch;
}

function invalid(message: string): CoverError {
  return { error: { kind: 'invalidUrl', message } };
}

function isLoopbackHostname(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1') return true;
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map(Number);
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  return octets[0] === 127;
}

function isBlockedHostname(hostname: string, allowLoopback: boolean): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (isLoopbackHostname(host)) return !allowLoopback;
  if (host === '0.0.0.0' || host === '::' || host === '::1') return true;
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map(Number);
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

function coverResponse(
  body: Uint8Array,
  contentType: string,
  cacheState: 'hit' | 'miss' | 'bypass',
): Response {
  const bytes = Uint8Array.from(body);
  return new Response(bytes.buffer, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'X-Aria-Cover-Cache': cacheState,
    },
  });
}

export function createCoverRoute(options: CoverRouteOptions = {}): Hono {
  const app = new Hono();
  const { cache } = options;
  const allowLoopback = options.allowLoopback === true;
  const fetchCover: typeof fetch =
    options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  app.get('/api/cover', async (c) => {
    const url = c.req.query('url');
    const size = c.req.query('size');
    if (url === undefined || url === '') {
      return c.json(invalid('url is required'), 400);
    }
    if (size !== undefined && size !== 's' && size !== 'l') {
      return c.json(invalid('size must be s or l'), 400);
    }

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return c.json(invalid('url must be absolute'), 400);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return c.json(invalid('url must use http or https'), 400);
    }
    if (isBlockedHostname(parsed.hostname, allowLoopback)) {
      return c.json(invalid('loopback and private hosts are not allowed'), 400);
    }

    const address: CoverCacheAddress = {
      url: parsed.toString(),
      size: size ?? 's',
    };
    if (cache !== undefined) {
      try {
        const cached = await cache.get(address);
        if (cached !== null) return coverResponse(cached.body, cached.contentType, 'hit');
      } catch {
        // A damaged cache must not block the online cover path.
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const upstream = await fetchCover(address.url, { signal: controller.signal });
      if (!upstream.ok) {
        return c.json(
          { error: { kind: 'upstreamFailed', message: `upstream responded ${upstream.status}` } },
          502,
        );
      }
      const contentType = upstream.headers.get('content-type') ?? 'application/octet-stream';
      const body = new Uint8Array(await upstream.arrayBuffer());
      let stored = false;
      if (cache !== undefined) {
        try {
          stored = await cache.put(address, { body, contentType });
        } catch {
          stored = false;
        }
      }
      return coverResponse(body, contentType, stored ? 'miss' : 'bypass');
    } catch {
      return c.json({ error: { kind: 'upstreamFailed', message: 'cover fetch failed' } }, 502);
    } finally {
      clearTimeout(timer);
    }
  });

  return app;
}
