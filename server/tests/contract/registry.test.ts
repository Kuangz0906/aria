import { describe, expect, it } from 'vitest';
import { providers } from '../../src/http/providers.ts';
import { createFakeAdapter, FAKE_PROVIDER_ID } from '../../src/providers/fake.ts';
import { createRegistry, defaultRegistry } from '../../src/providers/registry.ts';

describe('ProviderRegistry', () => {
  it('returns registered ids in registration order and resolves adapters', () => {
    const registry = createRegistry();
    const first = createFakeAdapter();
    const second = createFakeAdapter();
    registry.register('first', first);
    registry.register('second', second);
    expect(registry.ids()).toEqual(['first', 'second']);
    expect(registry.get('first')).toBe(first);
    expect(registry.get('second')).toBe(second);
    expect(registry.get('missing')).toBeUndefined();
  });

  it('rejects duplicate registration', () => {
    const registry = createRegistry();
    registry.register('dup', createFakeAdapter());
    expect(() => registry.register('dup', createFakeAdapter())).toThrow(Error);
  });

  it('registers the fake adapter in the default registry', () => {
    expect(defaultRegistry.ids()).toContain(FAKE_PROVIDER_ID);
    expect(defaultRegistry.ids()).toContain('fake');
    expect(defaultRegistry.get(FAKE_PROVIDER_ID)).toBeDefined();
  });
});

describe('GET /api/providers', () => {
  it('returns the registered provider ids as JSON', async () => {
    const res = await providers.request('/api/providers');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body: unknown = await res.json();
    expect(body).toEqual({ providers: defaultRegistry.ids() });
    expect(defaultRegistry.ids()).toContain('fake');
  });
});
