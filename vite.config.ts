import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));
const webPort = Number(process.env.MFR_WEB_PORT ?? 5173);
const serverPort = Number(process.env.MFR_SERVER_PORT ?? 8787);

export default defineConfig({
  root: 'web',
  // Keep this checkout's Vite/Vitest cache physically separate from the shared
  // node_modules so parallel checkouts cannot race on one .vite directory.
  cacheDir: fileURLToPath(new URL('./.vite-cache', import.meta.url)),
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: webPort,
    proxy: { '/api': `http://127.0.0.1:${serverPort}` },
  },
  build: { outDir: '../dist', emptyOutDir: true },
  test: {
    root: projectRoot,
    include: ['server/src/**/*.test.ts', 'server/tests/**/*.test.ts', 'web/src/**/*.test.ts'],
    environment: 'node',
  },
});
