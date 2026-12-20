import { describe, expect, it } from 'vitest';
import { health } from './health.ts';

describe('GET /api/health', () => {
  it('returns ok as JSON', async () => {
    const res = await health.request('/api/health');

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    await expect(res.json()).resolves.toEqual({ status: 'ok', service: 'musicflxrid' });
  });
});
