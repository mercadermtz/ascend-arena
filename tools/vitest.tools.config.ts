import { defineConfig } from 'vite';
export default defineConfig({ test: { environment: 'node', include: ['tools/**/*.test.ts'] } } as any);
