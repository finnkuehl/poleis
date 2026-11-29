import { describe, expect, it } from 'vitest';
import { buildPrecacheManifest, hashString } from './precache';

const files = [
  { path: 'index.html', hash: 'a' },
  { path: 'assets/index-abc.js', hash: 'b' },
  { path: 'sw.js', hash: 'c' },
  { path: 'assets/brand/.DS_Store', hash: 'd' },
  { path: 'assets/buildings/.gitkeep', hash: 'g' },
  { path: 'manifest.webmanifest', hash: 'e' },
];

describe('buildPrecacheManifest', () => {
  it('lists every file except the worker and hidden files, adds the scope URL and sorts', () => {
    const { files: list } = buildPrecacheManifest(files);
    expect(list).toEqual(['./', 'assets/index-abc.js', 'index.html', 'manifest.webmanifest']);
  });

  it('gives the same version regardless of input order', () => {
    expect(buildPrecacheManifest(files).version).toBe(
      buildPrecacheManifest([...files].reverse()).version,
    );
  });

  it('changes the version when content or names change, not when sw.js changes', () => {
    const base = buildPrecacheManifest(files).version;
    const edited = files.map((f) => (f.path === 'index.html' ? { ...f, hash: 'x' } : f));
    expect(buildPrecacheManifest(edited).version).not.toBe(base);
    const renamed = files.map((f) =>
      f.path === 'assets/index-abc.js' ? { ...f, path: 'assets/index-def.js' } : f,
    );
    expect(buildPrecacheManifest(renamed).version).not.toBe(base);
    const swChanged = files.map((f) => (f.path === 'sw.js' ? { ...f, hash: 'z' } : f));
    expect(buildPrecacheManifest(swChanged).version).toBe(base);
  });
});

describe('hashString', () => {
  it('is stable and 8 hex digits', () => {
    expect(hashString('poleis')).toBe(hashString('poleis'));
    expect(hashString('poleis')).toMatch(/^[0-9a-f]{8}$/);
  });
});
