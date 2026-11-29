import { defineConfig } from 'vitest/config';

export default defineConfig(({ command, mode }) => ({
  // GitHub Pages serves the game under /poleis/ - only needed when building, locally "/" is enough
  // Director mode (`--mode regie`) is served from the root, also when built
  base: command === 'build' && mode !== 'regie' ? '/poleis/' : '/',
  server: { port: 5173 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
}));
