import { Hono } from 'hono';

type HealthBody = { status: 'ok'; service: 'musicflxrid' };

const healthBody: HealthBody = { status: 'ok', service: 'musicflxrid' };

export const health = new Hono().get('/api/health', (c) => c.json(healthBody, 200));
