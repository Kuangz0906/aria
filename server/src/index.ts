import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { health } from './http/health.ts';
import { providers } from './http/providers.ts';

const HOST = '127.0.0.1';
const PORT = Number(process.env.MFR_SERVER_PORT ?? 8787);

const app = new Hono();
app.route('/', health);
app.route('/', providers);

serve({ fetch: app.fetch, hostname: HOST, port: PORT }, (info) => {
  console.log(`MusicFlxRid server listening on http://${HOST}:${info.port}`);
});
