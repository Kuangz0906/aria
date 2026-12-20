import { describe, expect, it } from 'vitest';
import { createFakeAdapter } from '../../src/providers/fake.ts';
import { defineProviderContract } from './suite.ts';

defineProviderContract('fake', createFakeAdapter);

describe('fake adapter specifics', () => {
  it('returns no lyrics for qq:tr-4', async () => {
    const adapter = createFakeAdapter();
    const qr = await adapter.createLoginQr();
    await adapter.pollLoginQr(qr.key);
    await adapter.pollLoginQr(qr.key);
    const confirmed = await adapter.pollLoginQr(qr.key);
    if (confirmed.status !== 'confirmed') {
      throw new Error(`expected confirmed login, got ${confirmed.status}`);
    }
    const lyrics = await adapter.getLyrics(confirmed.credential, 'qq:tr-4');
    expect(lyrics).toEqual({ kind: 'none' });
  });
});
