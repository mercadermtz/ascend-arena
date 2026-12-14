import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  server: { port: 5199 },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as any);
