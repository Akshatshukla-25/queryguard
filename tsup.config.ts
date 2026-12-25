import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'capture/vitest': 'src/capture/vitest.ts',
    'cli/index': 'src/cli/index.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'node22',
  splitting: true,
  shims: false,
  external: [
    'vitest',
    'pg',
    'ioredis',
    'redis',
    '@prisma/client',
    '@google/genai',
  ],
});
