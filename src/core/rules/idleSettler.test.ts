import { describe, expect, it } from 'vitest';
import { economyConfig } from '../../data';
import { endTurn } from '../turn';
import { addCity, addUnit, at, makeTestState } from '../testing';
import { warnings } from './warnings';

const rows = Array.from({ length: 6 }, () => 'pppppp');

function setup() {
  const s = makeTestState(rows, { goods: { grain: 50, wood: 20 } });
  addCity(s, at(1, 1), { radius: 1, residents: 2 });
  return s;
}

const idleOf = (s: ReturnType<typeof setup>, id: number) =>
  s.units.find((u) => u.id === id)?.idleTurns;

describe('settler idle turns', () => {
  it('counts turns without order or action and resets when the settler acts', () => {
    let s = setup();
    const id = addUnit(s, 'settler', at(4, 4));
    s = endTurn(s);
    expect(idleOf(s, id)).toBe(1);
    s = endTurn(s);
    expect(idleOf(s, id)).toBe(2);
    s.units.find((u) => u.id === id)!.hasMoved = true;
    s = endTurn(s);
    expect(idleOf(s, id)).toBeUndefined();
  });

  it('does not count settlers with an order, nor other units', () => {
    let s = setup();
    const walking = addUnit(s, 'settler', at(4, 4));
    s.units.find((u) => u.id === walking)!.order = { to: at(5, 5), seenEnemies: [] };
    const scout = addUnit(s, 'scout', at(3, 4));
    s = endTurn(s);
    expect(idleOf(s, walking)).toBeUndefined();
    expect(s.units.find((u) => u.id === scout)?.idleTurns).toBeUndefined();
  });

  it('settlerWaiting: not at 1 turn, at the threshold, plural', () => {
    const s = setup();
    const a = addUnit(s, 'settler', at(4, 4));
    const b = addUnit(s, 'settler', at(4, 3));
    const find = () => warnings(s, 0).find((w) => w.kind === 'settlerWaiting');
    s.units.find((u) => u.id === a)!.idleTurns = economyConfig.warnings.settlerIdleTurns - 1;
    expect(find()).toBeUndefined();
    s.units.find((u) => u.id === a)!.idleTurns = economyConfig.warnings.settlerIdleTurns;
    expect(find()).toEqual({ kind: 'settlerWaiting', unitId: a, count: 1 });
    s.units.find((u) => u.id === b)!.idleTurns = economyConfig.warnings.settlerIdleTurns + 1;
    expect(find()).toEqual({ kind: 'settlerWaiting', unitId: a, count: 2 });
  });
});

describe('beingCaptured warning', () => {
  it('names own cities with an enemy capturer and comes first', () => {
    const s = setup();
    const city = s.cities[0];
    const enemy = addUnit(s, 'hoplite', city.center, { owner: 1 });
    s.units.find((u) => u.id === enemy)!.capturing = city.id;
    const list = warnings(s, 0);
    expect(list[0]).toMatchObject({
      kind: 'beingCaptured',
      cityId: city.id,
      by: 1,
      hex: city.center,
    });
  });

  it('ignores an enemy unit that merely stands next to the city', () => {
    const s = setup();
    addUnit(s, 'hoplite', at(2, 1), { owner: 1 });
    expect(warnings(s, 0).map((w) => w.kind)).not.toContain('beingCaptured');
  });
});
