import { describe, expect, it } from 'vitest';
import type { GroupOutcome } from '../core/rules/orders';
import { visibleTiles } from '../core/rules/vision';
import { createGameState, type GameState, type Unit } from '../core/state';
import { hexAtIndex } from '../core/map';
import {
  armyComposition,
  armyTitle,
  cannotJoinText,
  groupOrderMessage,
  isAttackTarget,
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
    spotted = 0,
  ): Parameters<typeof groupOrderMessage>[0] => ({
    outcome,
    ordered: [1, 2, 3],
    leftOut,
    blocked,
    spotted,
  });
  const info = { turns: 2, guess: false, attackTarget: false, inPosition: 0, moved: true };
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

  it('adds the further enemies an attacking army noticed', () => {
    const more = (n: number) => group('underway', [], [], n);
    const at = { attackTarget: true, inPosition: 1 };
    expect(text(more(1), at)).toBe(
      '1 of 3 units in position. Tap a unit to attack.\n1 more enemy discovered',
    );
    expect(groupOrderMessage(more(2), info)).toEqual({
      text: 'Army of 3 on its way – arrives in 2 turns\n2 more enemies discovered',
      kind: 'info',
    });
    // Also when there is no other text.
    expect(text(group('arrived', [], [], 2), { turns: 0 })).toBe('2 more enemies discovered');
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

  it('answers when nobody moved and nobody marches', () => {
    const done = { turns: 0, moved: false };
    expect(groupOrderMessage(group('arrived'), { ...info, ...done })).toEqual({
      text: 'Your army is already there.',
      kind: 'info',
    });
    const full = 'No free spot next to the enemy. Your army waits behind the front.';
    expect(groupOrderMessage(group('arrived'), { ...info, ...done, attackTarget: true })).toEqual({
      text: full,
      kind: 'info',
    });
    // Also when units closed up but none of them reaches the enemy.
    expect(text(group('arrived'), { turns: 0, attackTarget: true })).toBe(full);
    // Another line already answers.
    expect(text(group('arrived', [4]), done)).toBe('1 unit has no way there');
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

describe('isAttackTarget', () => {
  const start = createGameState('army-target', { settings: { aiCount: 1 } });
  const visible = visibleTiles(start, 0);
  const seen = visible.indexOf(true);
  const hidden = visible.indexOf(false);
  const at = (i: number) => hexAtIndex(start.map, i);
  const world = (i: number, over: { unit?: boolean; building?: string }): GameState => {
    const state = structuredClone(start);
    state.players[0].explored = state.players[0].explored.map((e, k) => e || k === seen);
    // The viewer's own units and buildings stay: they are what sees the map.
    state.units = state.units.filter((u) => u.owner === 0);
    state.buildings = state.buildings.filter((b) => b.owner === 0);
    if (over.unit) state.units.push({ id: 90, owner: 1, hex: at(i), aboard: null } as Unit);
    if (over.building) {
      const building = { id: 91, owner: 1, type: over.building, hex: at(i) };
      state.buildings.push(building as GameState['buildings'][number]);
    }
    return state;
  };
  const check = (i: number, over: Parameters<typeof world>[1]) =>
    isAttackTarget(world(i, over), 0, at(i));

  it('is an enemy unit the player can see', () => {
    expect(check(seen, { unit: true })).toBe(true);
    expect(check(hidden, { unit: true })).toBe(false);
  });
  it('is an enemy watchtower on an explored tile', () => {
    expect(check(seen, { building: 'borderTower' })).toBe(true);
    const unexplored = start.players[0].explored.indexOf(false);
    expect(check(unexplored, { building: 'borderTower' })).toBe(false);
  });
  it('is a city center only for the unit standing on it', () => {
    expect(check(seen, { building: 'cityCenter' })).toBe(false);
    expect(check(seen, { building: 'cityCenter', unit: true })).toBe(true);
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
