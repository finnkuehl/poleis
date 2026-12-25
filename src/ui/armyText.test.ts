import { describe, expect, it } from 'vitest';
import type { GroupOutcome } from '../core/rules/orders';
import type { Unit } from '../core/state';
import {
  armyComposition,
  armyTitle,
  cannotJoinText,
  groupOrderMessage,
  orderLineChoices,
} from './armyText';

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
    outcome: GroupOutcome['outcome'],
    leftOut: number[] = [],
    blocked: number[] = [],
  ): Parameters<typeof groupOrderMessage>[0] => ({
    outcome,
    ordered: [1, 2, 3],
    leftOut,
    blocked,
  });
  const info = { turns: 2, guess: false, attackTarget: false, inPosition: 0 };
  const text = (
    g: Parameters<typeof groupOrderMessage>[0],
    extra: Partial<typeof info> = {},
  ): string | undefined => groupOrderMessage(g, { ...info, ...extra })?.text;

  it('says how long the army marches', () => {
    expect(groupOrderMessage(group('underway'), info)).toEqual({
      text: 'Army of 3 on its way – arrives in 2 turns',
      kind: 'info',
    });
    expect(text(group('underway'), { guess: true })).toBe('Army of 3 on its way – about 2 turns');
  });

  it('says why it stopped', () => {
    expect(groupOrderMessage(group('enemySpotted'), info)).toEqual({
      text: 'Army stopped: enemy in sight',
      kind: 'error',
    });
  });

  it('counts the units at the enemy', () => {
    const at = { attackTarget: true, inPosition: 1 };
    expect(text(group('underway'), at)).toBe('1 of 3 units in position. Tap a unit to attack.');
    const done = 'Your army is in position. Tap a unit to attack.';
    expect(text(group('underway'), { ...at, turns: 0 })).toBe(done);
    expect(text(group('arrived'), { ...at, turns: 0 })).toBe(done);
    expect(groupOrderMessage(group('arrived'), { ...info, turns: 0 })).toBeNull();
  });

  it('names blocked and left out units', () => {
    expect(groupOrderMessage(group('underway', [], [1]), info)).toEqual({
      text: 'Army of 2 on its way – arrives in 2 turns\n1 unit is blocked',
      kind: 'error',
    });
    expect(text(group('underway', [], [1, 2]), { turns: 0 })).toBe('2 units are blocked');
    expect(text(group('arrived', [4]), { turns: 0 })).toBe('1 unit has no way there');
    expect(text(group('underway', [4, 5]))).toContain('2 units have no way there');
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
