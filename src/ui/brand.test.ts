import { describe, expect, it } from 'vitest';
import { brandUrl } from './brand';

describe('brandUrl', () => {
  it('points at the logo files in public/assets/brand', () => {
    expect(brandUrl('lockup-horizontal', 'dark', '/poleis/')).toBe(
      '/poleis/assets/brand/poleis-lockup-horizontal-on-dark.svg',
    );
    expect(brandUrl('mark', 'light', '/')).toBe('/assets/brand/poleis-mark-on-light.svg');
  });

  it('uses the base path of the build by default', () => {
    expect(brandUrl('mark', 'dark')).toBe(
      `${import.meta.env.BASE_URL}assets/brand/poleis-mark-on-dark.svg`,
    );
  });
});
