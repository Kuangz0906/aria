import { Hono } from 'hono';

const TIMEOUT_MS = 8_000;
const QQ_COVER_SIZE = {
  s: 300,
  l: 800,
} as const;

interface CoverError {
  error: { kind: string; message: string };
}

function invalid(message: string): CoverError {
  return { error: { kind: 'invalidUrl', message } };
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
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

export function coverUpstreamUrl(url: string, size: 's' | 'l' | undefined): string {
  if (size === undefined) return url;
  const edge = QQ_COVER_SIZE[size];
  return url.replace(/(T002R)\d+x\d+(M)/, `$1${edge}x${edge}$2`);
}

export function createCoverRoute(): Hono {
  const app = new Hono();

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
    if (isBlockedHostname(parsed.hostname)) {
      return c.json(invalid('loopback and private hosts are not allowed'), 400);
    }
    const upstreamUrl = coverUpstreamUrl(parsed.toString(), size);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const upstream = await fetch(upstreamUrl, { signal: controller.signal });
      if (!upstream.ok) {
        return c.json(
          { error: { kind: 'upstreamFailed', message: `upstream responded ${upstream.status}` } },
          502,
        );
      }
      const contentType = upstream.headers.get('content-type') ?? 'application/octet-stream';
      const body = await upstream.arrayBuffer();
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' },
      });
    } catch {
      return c.json({ error: { kind: 'upstreamFailed', message: 'cover fetch failed' } }, 502);
    } finally {
      clearTimeout(timer);
    }
  });

  return app;
}
