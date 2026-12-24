import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['packages/*/test/**/*.test.ts', 'apps/server/test/**/*.test.ts'], fileParallelism: false, testTimeout: 30000 } });
