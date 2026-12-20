import { Hono } from 'hono';
import { defaultRegistry } from '../providers/registry.ts';

type ProvidersBody = { providers: string[] };

export const providers = new Hono().get('/api/providers', (c) => {
  const body: ProvidersBody = { providers: defaultRegistry.ids() };
  return c.json(body, 200);
});
