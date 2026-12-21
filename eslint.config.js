import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: ['dist/**', 'node_modules/**', '.vite-cache/**', 'data/**', 'qq-bridge/**', 'tools/**', '.agents/**', '.zcode/**', '.audit/**'],
  },
  {
    files: ['web/src/**/*.{ts,tsx}', 'server/src/**/*.ts', 'shared/src/**/*.ts', 'server/tests/**/*.ts', 'scripts/**/*.ts', 'vite.config.ts'],
  },
);
