// Pure helpers for the hot-seat part of the start menu (no DOM): how many rivals can be chosen,
// which colors the players start with and what happens when a color is picked.
import { gameConfig } from '../data';

/** One human as the start menu holds it. */
export interface SetupPlayer {
  name: string;
  /** Index into the player colors. */
  color: number;
}

/**
 * The numbers of rival civilizations that can be chosen with `humans` humans: 1..3 with one
 * human (as always), 0..(4 - humans) with several (no rival at all is fine when people play each
 * other).
 */
export function rivalOptions(humans: number): number[] {
  const max = Math.min(gameConfig.maxAiCount, gameConfig.maxCivilizations - humans);
  const min = humans > 1 ? 0 : 1;
  const out: number[] = [];
  for (let n = min; n <= max; n++) out.push(n);
  return out;
}

/** The selected number of rivals, cut down to what `humans` humans leave room for. */
export function clampRivals(selected: number, humans: number): number {
  const options = rivalOptions(humans);
  return Math.max(options[0], Math.min(options[options.length - 1], selected));
}

/** The lowest color index that is not in `taken`. */
export function lowestFreeColor(taken: readonly number[]): number {
  for (let c = 0; c < gameConfig.playerColorCount; c++) if (!taken.includes(c)) return c;
  return 0;
}

/** Colors for `count` players: player i gets the lowest color the earlier players did not take. */
export function defaultColors(count: number): number[] {
  const colors: number[] = [];
  for (let i = 0; i < count; i++) colors.push(lowestFreeColor(colors));
  return colors;
}

/**
 * `colors` after player `index` picks `color`. If another player has that color, the two swap, so
 * colors stay unique.
 */
export function pickColor(colors: readonly number[], index: number, color: number): number[] {
  const next = [...colors];
  const other = next.findIndex((c, i) => i !== index && c === color);
  if (other >= 0) next[other] = next[index];
  next[index] = color;
  return next;
}
