// The Poleis logo for the HTML UI: the Tholos mark and the lockup with the name, from
// public/assets/brand. The lettering is drawn as shapes, so no font has to load.
import { en } from '../i18n/en';
import { el } from './dom';

export type BrandLogo = 'lockup-horizontal' | 'mark';
/** Which ground the logo stands on: 'dark' = marble temple, 'light' = ink temple. */
export type BrandGround = 'dark' | 'light';

export function brandUrl(
  logo: BrandLogo,
  ground: BrandGround,
  base: string = import.meta.env.BASE_URL,
): string {
  return `${base}assets/brand/poleis-${logo}-on-${ground}.svg`;
}

/**
 * The logo as an image. The lockup carries the game's name as its alt text; the mark alone is
 * decoration next to a written name and stays silent for screen readers.
 */
export function brandLogo(logo: BrandLogo, ground: BrandGround, className: string): HTMLElement {
  const img = el('img', className);
  img.src = brandUrl(logo, ground);
  img.alt = logo === 'mark' ? '' : en.gameTitle;
  img.decoding = 'async';
  img.draggable = false;
  return img;
}
