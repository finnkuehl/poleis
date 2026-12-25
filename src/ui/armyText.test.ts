import { describe, expect, it } from 'vitest';
import type { Unit } from '../core/state';
import {
  armyComposition,
  armyTitle,
  cannotJoinText,
  groupOrderMessage,
  orderLineChoices,
} from './armyText';

const info = { turns: 4, guess: false, attackTarget: false };

describe('army panel texts', () => {
  it('counts the units, most numerous first, with singular and plural', () => {
    expect(
      armyComposition(['archer', 'hoplite', 'spearman', 'hoplite', 'horseman', 'spearman']),
    ).toBe('2 spearmen, 2 hoplites, 1 archer, 1 horseman');
  });
  it('titles the panel', () => {
    expect(armyTitle(8)).toBe('Army · 8 units');
    expect(armyTitle(1)).toBe('Army · 1 unit');
  });
  it('says why a unit cannot join', () => {
    const unit = (over: Partial<Unit>) => ({ aboard: null, capturing: null, ...over }) as Unit;
    expect(cannotJoinText(unit({ capturing: 3 }))).toContain('capturing');
    expect(cannotJoinText(unit({ type: 'trireme' }))).toBe('Only land units can march together.');
  });
});

describe('groupOrderMessage', () => {
  const group = (
    outcome: 'underway' | 'arrived' | 'enemySpotted',
    leftOut: number[] = [],
  ): Parameters<typeof groupOrderMessage>[0] => ({ outcome, ordered: [1, 2, 3], leftOut });

  it('tells how long the march takes, "about" for a guess', () => {
    expect(groupOrderMessage(group('underway'), info)).toEqual({
      text: 'Army of 3 on its way – arrives in 4 turns',
      kind: 'info',
    });
    expect(groupOrderMessage(group('underway'), { ...info, guess: true })?.text).toBe(
      'Army of 3 on its way – about 4 turns',
    );
  });
  it('says the way is blocked when nobody marches on', () => {
    expect(groupOrderMessage(group('underway'), { ...info, turns: 0 })).toEqual({
      text: 'Army stopped: the way is blocked',
      kind: 'error',
    });
  });
  it('says why the army stopped', () => {
    expect(groupOrderMessage(group('enemySpotted'), info)).toEqual({
      text: 'Army stopped: enemy in sight',
      kind: 'error',
    });
  });
  it('is silent on arrival, except at an attack target', () => {
    expect(groupOrderMessage(group('arrived'), info)).toBeNull();
    expect(groupOrderMessage(group('arrived'), { ...info, attackTarget: true })?.text).toBe(
      'Your army is in position. Tap a unit to attack.',
    );
  });
  it('adds the units without a way', () => {
    expect(groupOrderMessage(group('arrived', [4]), info)?.text).toBe('1 unit has no way there');
    expect(groupOrderMessage(group('underway', [4, 5]), info)?.text).toBe(
      'Army of 3 on its way – arrives in 4 turns\n2 units have no way there',
    );
  });
});

describe('orderLineChoices', () => {
  const unit = (id: number, q: number, group?: number): Unit =>
    ({ id, hex: { q, r: 0 }, order: { to: { q: 10, r: 0 }, seenEnemies: [], group } }) as never;
  const idle = { id: 9, hex: { q: 0, r: 0 }, order: null } as never;
  const units = [unit(1, 2, 7), unit(2, 5, 7), unit(3, 0), idle];

  it('draws one line per group, led by the member nearest to its destination', () => {
    expect(orderLineChoices(units, null, null)).toEqual([
      { unitIds: [2, 1], active: false },
      { unitIds: [3], active: false },
    ]);
  });
  it('is active for a selected member or exactly this army', () => {
    expect(orderLineChoices(units, 1, null)[0].active).toBe(true);
    expect(orderLineChoices(units, null, [1, 2])[0].active).toBe(true);
    expect(orderLineChoices(units, null, [1])[0].active).toBe(false);
    expect(orderLineChoices(units, null, [3])[1].active).toBe(false);
  });
});
