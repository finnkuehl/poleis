import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vitest/config';
import { buildPrecacheManifest, type BuildFile } from './src/pwa/precache.ts';

/** All files below `dir` as paths relative to `root` (forward slashes) with a content hash. */
function listBuildFiles(root: string, dir = root): BuildFile[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listBuildFiles(root, full);
    const hash = createHash('sha1').update(readFileSync(full)).digest('hex').slice(0, 12);
    return [{ path: relative(root, full).split('\\').join('/'), hash }];
  });
}

/** After the build: writes the file list and version into dist/sw.js (offline cache). */
function serviceWorkerPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'poleis-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle(error) {
      // A failed build has no dist folder: do not hide the real error behind an ENOENT
      if (error) return;
      const swPath = join(outDir, 'sw.js');
      const { files, version } = buildPrecacheManifest(listBuildFiles(outDir));
      const source = readFileSync(swPath, 'utf8')
        .replace('__SW_VERSION__', () => version)
        .replace('__SW_FILES__', () => JSON.stringify(files));
      writeFileSync(swPath, source);
    },
  };
}

export default defineConfig(({ command, mode }) => ({
  // GitHub Pages serves the game under /poleis/ - only needed when building, locally "/" is enough
  // Director mode (`--mode regie`) is served from the root, also when built
  base: command === 'build' && mode !== 'regie' ? '/poleis/' : '/',
  // Offline support only in the normal production build, not in director mode
  plugins: mode === 'regie' ? [] : [serviceWorkerPlugin()],
  server: { port: 5173 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
}));
