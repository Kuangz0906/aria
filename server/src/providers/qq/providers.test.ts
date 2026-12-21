import { describe, expect, it } from 'vitest';
import { providers } from '../../http/providers.ts';
import { defaultRegistry } from '../registry.ts';

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function parseProviderIds(body: unknown): string[] {
  if (typeof body !== 'object' || body === null || !('providers' in body)) {
    throw new Error('providers response is missing the providers field');
  }
  const value = body.providers;
  if (!isUnknownArray(value)) {
    throw new Error('providers response is not an array');
  }
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new Error('providers response contains a non-string id');
    }
    ids.push(item);
  }
  return ids;
}

describe('default registry with qq', () => {
  it('registers fake and qq', () => {
    const ids = defaultRegistry.ids();
    expect(ids).toContain('fake');
    expect(ids).toContain('qq');
    expect(defaultRegistry.get('qq')).toBeDefined();
  });

  it('lists qq from GET /api/providers', async () => {
    const res = await providers.request('/api/providers');
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    const ids = parseProviderIds(body);
    expect(ids).toContain('fake');
    expect(ids).toContain('qq');
    expect(ids).toEqual(defaultRegistry.ids());
  });
});
