import { describe, expect, it } from 'vitest';
import {
  clampRivals,
  defaultColors,
  lowestFreeColor,
  pickColor,
  rivalOptions,
} from './hotseatSetup';

describe('rivalOptions', () => {
  it('is 1..3 with one human and 0..(4 - humans) with several', () => {
    expect(rivalOptions(1)).toEqual([1, 2, 3]);
    expect(rivalOptions(2)).toEqual([0, 1, 2]);
    expect(rivalOptions(3)).toEqual([0, 1]);
    expect(rivalOptions(4)).toEqual([0]);
  });
});

describe('clampRivals', () => {
  it('cuts the selection to the new maximum and keeps it otherwise', () => {
    expect(clampRivals(3, 2)).toBe(2);
    expect(clampRivals(2, 3)).toBe(1);
    expect(clampRivals(2, 4)).toBe(0);
    expect(clampRivals(2, 2)).toBe(2);
    expect(clampRivals(1, 3)).toBe(1);
  });
  it('lifts 0 to 1 for a single human', () => {
    expect(clampRivals(0, 1)).toBe(1);
  });
});

describe('colors', () => {
  it('finds the lowest free color', () => {
    expect(lowestFreeColor([])).toBe(0);
    expect(lowestFreeColor([0, 2])).toBe(1);
    expect(lowestFreeColor([0, 1, 2])).toBe(3);
  });
  it('gives every player the lowest color not taken before', () => {
    expect(defaultColors(3)).toEqual([0, 1, 2]);
    expect(defaultColors(1)).toEqual([0]);
  });
  it('swaps with the player who has the picked color', () => {
    expect(pickColor([0, 1, 2], 0, 2)).toEqual([2, 1, 0]);
    expect(pickColor([0, 1, 2], 1, 3)).toEqual([0, 3, 2]);
    expect(pickColor([0, 1], 0, 0)).toEqual([0, 1]);
  });
  it('does not change the input', () => {
    const colors = [0, 1];
    pickColor(colors, 0, 1);
    expect(colors).toEqual([0, 1]);
  });
});
