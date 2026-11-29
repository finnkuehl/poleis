// Pure helpers for the offline cache (PWA). Used by the build step in vite.config.ts,
// which writes the result into the service worker (public/sw.js). No DOM, no Node APIs here.

/** One built file: path relative to the build folder (forward slashes) plus a content hash. */
export interface BuildFile {
  path: string;
  hash: string;
}

export interface PrecacheManifest {
  /** URLs relative to the service worker scope that are cached on install. */
  files: string[];
  /** Changes whenever any file name or content changes (used as the cache name suffix). */
  version: string;
}

/** Files that must never be cached: the worker itself. */
const EXCLUDED = new Set(['sw.js']);

/**
 * Hidden files (a path part starting with ".", e.g. `.gitkeep`, `.DS_Store`) are never cached:
 * GitHub Pages does not publish them, so a request would fail and with it the whole install.
 */
function isHidden(path: string): boolean {
  return path.split('/').some((part) => part.startsWith('.'));
}

/** Small non-cryptographic string hash (FNV-1a, 32 bit) as 8 hex digits. */
export function hashString(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Builds the precache list and version from the files of a production build.
 * The start page is listed as "./" (the scope URL) in addition to "index.html".
 * Order does not matter for the result: input is sorted so the version is stable.
 */
export function buildPrecacheManifest(buildFiles: BuildFile[]): PrecacheManifest {
  const kept = buildFiles
    .filter((file) => !EXCLUDED.has(file.path) && !isHidden(file.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const files = kept.map((file) => file.path);
  if (files.includes('index.html')) files.unshift('./');
  const version = hashString(kept.map((file) => `${file.path}:${file.hash}`).join('\n'));
  return { files, version };
}
