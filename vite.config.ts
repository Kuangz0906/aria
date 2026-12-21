import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: 'web',
  // Keep this checkout's Vite/Vitest cache physically separate from the shared
  // node_modules so parallel checkouts cannot race on one .vite directory.
  cacheDir: fileURLToPath(new URL('./.vite-cache', import.meta.url)),
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
  build: { outDir: '../dist', emptyOutDir: true },
  test: {
    root: projectRoot,
    include: ['server/src/**/*.test.ts', 'server/tests/**/*.test.ts', 'web/src/**/*.test.ts'],
    environment: 'node',
  },
});
