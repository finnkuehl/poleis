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
  it('points the food warning to the market only with a working marketplace', () => {
    const w: Warning = { kind: 'foodRunsOut', turns: 2 };
    expect(formatWarning(w, () => '', false)).not.toContain('market');
    expect(formatWarning(w, () => '', true)).toBe(
      'Food runs out in 2 turns – build a farm or fishery – or buy grain at the market',
    );
    expect(formatWarning({ kind: 'foodRunsOut', turns: 0 }, () => '', true)).toContain(
      'buy grain at the market',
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
    expect(formatWarning({ kind: 'idleWorkers', count: 14, paused: 0 })).toBe(
      '14 workers are idle – build something that needs workers',
    );
    expect(formatWarning({ kind: 'idleWorkers', count: 1, paused: 0 })).toContain(
      '1 worker is idle',
    );
    expect(formatWarning({ kind: 'idleWorkers', count: 6, paused: 2 })).toBe(
      '6 workers are idle \u2013 2 paused buildings could use them',
    );
    expect(formatWarning({ kind: 'idleWorkers', count: 1, paused: 1 })).toBe(
      '1 worker is idle \u2013 1 paused building could use them',
    );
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

describe('capture and settler warnings', () => {
  it('names the capturer and the city', () => {
    const w: Warning = {
      kind: 'beingCaptured',
      cityId: 1,
      nameIndex: 0,
      by: 1,
      hex: { q: 1, r: 1 },
    };
    expect(formatWarning(w, () => 'Sparta')).toBe(
      'Sparta is capturing Argos! Defeat the unit this turn',
    );
    expect(warningAction(w)).toEqual({ kind: 'tile', hex: { q: 1, r: 1 } });
  });
  it('uses singular and plural for waiting settlers and selects the unit', () => {
    expect(formatWarning({ kind: 'settlerWaiting', unitId: 4, count: 1 })).toBe(
      'A settler is waiting for orders',
    );
    expect(formatWarning({ kind: 'settlerWaiting', unitId: 4, count: 2 })).toBe(
      '2 settlers are waiting for orders',
    );
    expect(warningAction({ kind: 'settlerWaiting', unitId: 4, count: 2 })).toEqual({
      kind: 'unit',
      unitId: 4,
    });
  });
});

describe('warningAction', () => {
  it('places a house, opens the build menu, the overview or the tile', () => {
    const hex = { q: 1, r: 2 };
    expect(warningAction({ kind: 'cityFull', cityId: 1, nameIndex: 0 })).toEqual({
      kind: 'place',
      building: 'house',
      cityId: 1,
    });
    expect(warningAction({ kind: 'idleWorkers', count: 4, paused: 0 }).kind).toBe('build');
    expect(warningAction({ kind: 'idleWorkers', count: 4, paused: 2 }).kind).toBe('overview');
    expect(warningAction({ kind: 'foodRunsOut', turns: 1 }).kind).toBe('build');
    expect(warningAction({ kind: 'payRunsOut', turns: 1 }).kind).toBe('overview');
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
