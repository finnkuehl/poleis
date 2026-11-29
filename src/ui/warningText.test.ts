import { describe, expect, it } from 'vitest';
import type { Warning } from '../core/rules/warnings';
import { formatGoodLabel } from '../i18n/format';
import { formatWarning, warningAction } from './warningText';

describe('formatWarning', () => {
  it('names the city and the fix', () => {
    expect(formatWarning({ kind: 'cityFull', cityId: 1, nameIndex: 0 })).toBe(
      'Argos is full – build a house',
    );
  });
  it('counts turns for food and pay', () => {
    expect(formatWarning({ kind: 'foodRunsOut', turns: 3 })).toBe(
      'Food runs out in 3 turns – build a farm or fishery',
    );
    expect(formatWarning({ kind: 'foodRunsOut', turns: 1 })).toContain('in 1 turn ');
    expect(formatWarning({ kind: 'foodRunsOut', turns: 0 })).toContain('this turn');
    expect(formatWarning({ kind: 'payRunsOut', turns: 2 })).toBe(
      "Soldiers' pay runs out in 2 turns",
    );
    expect(formatWarning({ kind: 'payRunsOut', turns: 0 })).toBe(
      "Soldiers' pay runs out this turn",
    );
  });
  it('uses singular and plural', () => {
    expect(formatWarning({ kind: 'idleWorkers', count: 14 })).toBe(
      '14 workers are idle – build something that needs workers',
    );
    expect(formatWarning({ kind: 'idleWorkers', count: 1 })).toContain('1 worker is idle');
    const hex = { q: 0, r: 0 };
    expect(formatWarning({ kind: 'notConnected', count: 1, hex })).toBe('1 building has no road');
    expect(formatWarning({ kind: 'notConnected', count: 2, hex })).toBe('2 buildings have no road');
  });
  it('names the workshop, the good and how many more', () => {
    const one: Warning = { kind: 'missingInput', count: 1, building: 'sawmill', good: 'wood' };
    expect(formatWarning(one)).toBe('Sawmill is missing wood');
    expect(formatWarning({ ...one, count: 3 } as Warning)).toBe(
      'Sawmill is missing wood (+2 more)',
    );
  });
});

describe('warningAction', () => {
  it('places a house, opens the build menu, the overview or the tile', () => {
    const hex = { q: 1, r: 2 };
    expect(warningAction({ kind: 'cityFull', cityId: 1, nameIndex: 0 })).toEqual({
      kind: 'place',
      building: 'house',
    });
    expect(warningAction({ kind: 'idleWorkers', count: 4 }).kind).toBe('build');
    expect(warningAction({ kind: 'foodRunsOut', turns: 1 }).kind).toBe('overview');
    expect(warningAction({ kind: 'notConnected', count: 1, hex })).toEqual({ kind: 'tile', hex });
  });
});

describe('formatGoodLabel', () => {
  it('adds the change per turn when there is one', () => {
    expect(formatGoodLabel('wood', 4, 1)).toBe('Wood: 4, +1 per turn');
    expect(formatGoodLabel('wood', 4, -2)).toBe('Wood: 4, −2 per turn');
    expect(formatGoodLabel('wood', 4, 0)).toBe('Wood: 4');
  });
});
