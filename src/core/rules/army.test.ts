import { describe, expect, it } from 'vitest';
import { applyAction, type Action } from '../actions';
import { GOOD_IDS, type Stock, type UnitId } from '../../data';
import { distance, hexEquals, type Hex } from '../hex';
import type { GameState } from '../state';
import { addBuilding, addCity, addUnit, at, makeTestState } from '../testing';
import { armyAround, armyPlans, canJoinArmy } from './army';
import { reachableTiles } from './movement';
import { planMoveOrder } from './orders';

const ROW = 'pppppppppppppppp';
const OPEN = [ROW, ROW, ROW, ROW, ROW];

function richState(rows: string[]): GameState {
  const s = makeTestState(rows);
  const goods = {} as Stock;
  for (const id of GOOD_IDS) goods[id] = 1000;
  s.players[0].goods = goods;
  return s;
}

/** Adds the passive player 1 with a far-away city. */
function addPlayer1(s: GameState): void {
  s.players.push({
    id: 1,
    isHuman: false,
    civ: null,
    name: '',
    color: 1,
    alive: true,
    goods: { ...s.players[0].goods },
    explored: s.map.tiles.map(() => true),
    eventsSeen: 0,
  });
  addCity(s, at(s.map.width - 1, s.map.height - 1), { owner: 1, radius: 0 });
}

function run(s: GameState, a: Action) {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`Action failed: ${r.error.code}`);
  return r;
}
const act = (s: GameState, a: Action) => run(s, a).state;
const march = (s: GameState, unitIds: number[], to: Hex) =>
  run(s, { type: 'setGroupOrder', unitIds, to });
const errorOf = (s: GameState, a: Action) => {
  const r = applyAction(s, a);
  return r.ok ? 'ok' : r.error.code;
};
const unitOf = (s: GameState, id: number) => s.units.find((u) => u.id === id)!;
const hexOf = (s: GameState, id: number) => unitOf(s, id).hex;

/** Units of the given types in row 2, starting at column 0. */
function army(s: GameState, types: UnitId[]): number[] {
  return types.map((t, i) => addUnit(s, t, at(i, 2)));
}

describe('pace', () => {
  it('a horseman walks as far as the spearmen with him', () => {
    const s = richState(OPEN);
    const a = addUnit(s, 'spearman', at(0, 1));
    const h = addUnit(s, 'horseman', at(0, 2));
    const b = addUnit(s, 'spearman', at(0, 3));
    let r = march(s, [a, h, b], at(10, 2)).state;
    const col = (id: number) => distance(hexOf(r, id), at(10, 2));
    expect(distance(hexOf(r, h), at(0, 2))).toBe(2);
    expect(unitOf(r, h).movesLeft).toBe(1);
    const before = col(h);
    r = act(r, { type: 'endTurn' });
    expect(before - col(h)).toBe(2);
  });

  it('a horseman alone goes 3', () => {
    const s = richState(OPEN);
    const h = addUnit(s, 'horseman', at(0, 2));
    const r = march(s, [h], at(10, 2)).state;
    expect(hexOf(r, h)).toEqual(at(3, 2));
  });

  it('the preview and the plan of the order use the group pace', () => {
    const s = richState(OPEN);
    const h = addUnit(s, 'horseman', at(0, 2));
    const a = addUnit(s, 'spearman', at(0, 3));
    const preview = armyPlans(s, [h, a], at(10, 2)).find((p) => p.unitId === h)!;
    expect(preview.plan.stops[0].hex).toEqual(at(2, 2));
    const r = march(s, [h, a], at(10, 2)).state;
    const order = unitOf(r, h).order!;
    const plan = planMoveOrder(r, h, order.to);
    expect(plan.ok && plan.plan.turns).toBe(4);
    const alone = planMoveOrder(r, h, order.to, { pace: 3 });
    expect(alone.ok && alone.plan.turns).toBe(3);
  });
});

describe('stopping together', () => {
  function marching() {
    const s = richState(OPEN);
    addPlayer1(s);
    const ids = army(s, ['spearman', 'spearman', 'spearman']);
    const r = march(s, ids, at(13, 2));
    expect(r.groupOutcome).toEqual({
      outcome: 'underway',
      ordered: ids,
      leftOut: [],
      blocked: [],
      spotted: 0,
    });
    return { s: r.state, ids };
  }

  it('on a new enemy: one report, nobody keeps the order', () => {
    const { s, ids } = marching();
    addUnit(s, 'spearman', at(6, 0), { owner: 1 });
    const hexes = ids.map((id) => hexOf(s, id));
    const r = act(s, { type: 'endTurn' });
    expect(ids.map((id) => unitOf(r, id).order)).toEqual([null, null, null]);
    // The front steps once and sees it; the two behind do not walk at all.
    expect(ids.slice(0, 2).map((id) => hexOf(r, id))).toEqual(hexes.slice(0, 2));
    const orders = r.lastReport!.orders;
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ outcome: 'enemySpotted', units: 3 });
  });

  it('on being shot', () => {
    const { s, ids } = marching();
    // The rear unit was hit: even the front does not walk.
    unitOf(s, ids[0]).order!.shot = true;
    const r = act(s, { type: 'endTurn' });
    expect(r.units.every((u) => u.owner !== 0 || !u.order)).toBe(true);
    expect(r.lastReport!.orders).toEqual([
      { unitId: ids[0], unitType: 'spearman', outcome: 'underFire', units: 3 },
    ]);
  });

  it('on fire ahead', () => {
    const s = richState([ROW, ROW, ROW]);
    addPlayer1(s);
    const ids = [0, 1, 2].map((c) => addUnit(s, 'spearman', at(c, 0)));
    const started = march(s, ids, at(13, 0)).state;
    // A tower the orders did not know about, covering the whole width of the way.
    addBuilding(started, 'borderTower', at(8, 1), 1);
    let r = started;
    for (let i = 0; i < 4 && unitOf(r, ids[0]).order; i++) r = act(r, { type: 'endTurn' });
    expect(ids.every((id) => !unitOf(r, id).order)).toBe(true);
    expect(r.lastReport!.orders).toHaveLength(1);
    expect(r.lastReport!.orders[0]).toMatchObject({ outcome: 'fireAhead', units: 3 });
  });

  it('after one of them is attacked, even if it dies', () => {
    const { s, ids } = marching();
    const front = ids[2];
    unitOf(s, front).hp = 1;
    const { q, r } = hexOf(s, front);
    const enemy = addUnit(s, 'spearman', { q: q + 1, r }, { owner: 1 });
    s.currentPlayer = 1;
    const after = act(s, { type: 'attack', unitId: enemy, targetId: front });
    expect(after.units.find((u) => u.id === front)).toBeUndefined();
    expect(unitOf(after, ids[0]).order).toBeNull();
    expect(unitOf(after, ids[1]).order).toBeNull();
  });

  it('blocked and arrived only concern one unit', () => {
    const s = richState([ROW]);
    const a = addUnit(s, 'spearman', at(0, 0));
    const b = addUnit(s, 'spearman', at(6, 0));
    // One on each side of the target: each arrives on its own.
    let r = march(s, [a, b], at(3, 0)).state;
    expect(unitOf(r, b).order).not.toBeNull();
    r = act(r, { type: 'endTurn' });
    expect(r.lastReport!.orders.map((o) => o.outcome)).toContain('arrived');
    expect(r.lastReport!.orders.every((o) => o.units === undefined)).toBe(true);

    const t = richState([ROW]);
    const c = addUnit(t, 'spearman', at(0, 0));
    const d = addUnit(t, 'spearman', at(14, 0));
    let u = march(t, [c, d], at(7, 0)).state;
    // Two settlers in a row: too many to walk through.
    addUnit(u, 'settler', at(3, 0));
    addUnit(u, 'settler', at(4, 0));
    u = act(u, { type: 'endTurn' });
    expect(unitOf(u, c).order).toBeNull();
    expect(unitOf(u, d).order).not.toBeNull();
    expect(u.lastReport!.orders).toEqual([{ unitId: c, unitType: 'spearman', outcome: 'blocked' }]);
  });
});

describe('marching in a line', () => {
  it('all advance in a one-tile corridor: the front walks first', () => {
    const s = richState([ROW]);
    const ids = [0, 1, 2].map((c) => addUnit(s, 'spearman', at(c, 0)));
    let r = march(s, ids, at(12, 0)).state;
    expect(ids.map((id) => hexOf(r, id))).toEqual([at(2, 0), at(3, 0), at(4, 0)]);
    for (let i = 0; i < 6; i++) r = act(r, { type: 'endTurn' });
    expect(ids.map((id) => hexOf(r, id))).toEqual([at(10, 0), at(11, 0), at(12, 0)]);
    expect(ids.every((id) => !unitOf(r, id).order)).toBe(true);
  });

  it('a unit that cannot keep up in forest does not block the march', () => {
    const s = richState(['pppfpppppppp']);
    const ids = [0, 1, 2].map((c) => addUnit(s, 'spearman', at(c, 0)));
    let r = march(s, ids, at(11, 0)).state;
    for (let i = 0; i < 8; i++) r = act(r, { type: 'endTurn' });
    expect(ids.map((id) => hexOf(r, id))).toEqual([at(9, 0), at(10, 0), at(11, 0)]);
  });
});

describe('passing own units', () => {
  it('an archer in a one-tile pass does not keep the melee units behind it from the front', () => {
    const wall = 'm'.repeat(16);
    const s = richState([wall, ROW, wall, ROW]);
    addPlayer1(s);
    const target = at(10, 1);
    addUnit(s, 'hoplite', target, { owner: 1 });
    // The archer already stands on its spot, at its range.
    const archer = addUnit(s, 'archer', at(8, 1));
    const spears = [6, 5].map((c) => addUnit(s, 'spearman', at(c, 1)));
    let r = march(s, [archer, ...spears], target).state;
    for (let i = 0; i < 4; i++) r = act(r, { type: 'endTurn' });
    expect(r.units.filter((u) => u.order)).toEqual([]);
    expect(hexOf(r, archer)).toEqual(at(8, 1));
    expect(spears.map((id) => hexOf(r, id))).toEqual([at(9, 1), at(7, 1)]);
  });
});

describe('around an enemy', () => {
  const target = at(8, 2);

  it('an enemy unit on its city center: the army ends next to it', () => {
    const s = richState(OPEN);
    addPlayer1(s);
    addCity(s, target, { owner: 1, radius: 0 });
    addUnit(s, 'hoplite', target, { owner: 1 });
    s.players[0].explored = s.map.tiles.map(() => true);
    const ids = army(s, ['spearman', 'spearman', 'spearman']);
    ids.forEach((id, i) => (unitOf(s, id).hex = at(6, i + 1)));
    let r = march(s, ids, target).state;
    for (let i = 0; i < 4; i++) r = act(r, { type: 'endTurn' });
    for (const id of ids.filter((id) => r.units.some((u) => u.id === id))) {
      expect(distance(hexOf(r, id), target)).toBe(1);
    }
  });

  it('an empty enemy city center: one unit captures, the others stand around it', () => {
    const s = richState(OPEN);
    addPlayer1(s);
    addCity(s, target, { owner: 1, radius: 0 });
    // Peace time is over for the passive enemy too: take its fire out of the picture.
    const scout = addUnit(s, 'scout', at(6, 1));
    const ids = [at(7, 2), at(6, 2), at(6, 3)].map((h) => addUnit(s, 'spearman', h));
    const r = march(s, [scout, ...ids], target).state;
    const onCity = r.units.filter((u) => hexEquals(u.hex, target));
    expect(onCity.map((u) => u.type)).toEqual(['spearman']);
    expect(onCity[0].capturing).not.toBeNull();
    for (const id of [scout, ...ids].filter((id) => id !== onCity[0].id)) {
      expect(distance(hexOf(r, id), target)).toBe(1);
    }
  });

  it('a single order still fails on an enemy', () => {
    const s = richState(OPEN);
    addPlayer1(s);
    addUnit(s, 'hoplite', target, { owner: 1 });
    const id = addUnit(s, 'spearman', at(6, 2));
    expect(errorOf(s, { type: 'setOrder', unitId: id, to: target })).toBe('destinationOccupied');
    expect(errorOf(s, { type: 'setGroupOrder', unitIds: [id], to: target })).toBe('ok');
  });

  it('an enemy watchtower on the target', () => {
    const s = richState(OPEN);
    addPlayer1(s);
    addBuilding(s, 'borderTower', target, 1);
    const id = addUnit(s, 'spearman', at(5, 2));
    const r = march(s, [id], target).state;
    expect(distance(hexOf(r, id), target)).toBe(1);
  });
});

describe('who takes part', () => {
  it('leaves out a unit without a way and fails if none can go', () => {
    const s = richState(['ppppppp', 'mmmmmmm', 'ppppppp']);
    const a = addUnit(s, 'spearman', at(0, 0));
    const b = addUnit(s, 'spearman', at(0, 2));
    const r = march(s, [a, b], at(5, 0));
    expect(r.groupOutcome!.ordered).toEqual([a]);
    expect(r.groupOutcome!.leftOut).toEqual([b]);
    expect(unitOf(r.state, b).order).toBeNull();
    expect(errorOf(s, { type: 'setGroupOrder', unitIds: [b], to: at(5, 0) })).toBe('noPath');
  });

  it('counts a unit on the target as arrived', () => {
    const s = richState(OPEN);
    const a = addUnit(s, 'spearman', at(5, 2));
    const r = march(s, [a], at(5, 2));
    expect(r.groupOutcome).toEqual({
      outcome: 'arrived',
      ordered: [a],
      leftOut: [],
      blocked: [],
      spotted: 0,
    });
  });

  it('rejects bad ids', () => {
    const s = richState([ROW, 'cccccccccccccccc']);
    addPlayer1(s);
    const a = addUnit(s, 'spearman', at(0, 0));
    const foreign = addUnit(s, 'spearman', at(4, 0), { owner: 1 });
    const ship = addUnit(s, 'transport', at(0, 1));
    const passenger = addUnit(s, 'spearman', at(0, 1));
    unitOf(s, passenger).aboard = ship;
    const code = (unitIds: number[]) =>
      errorOf(s, { type: 'setGroupOrder', unitIds, to: at(8, 0) });
    expect(code([])).toBe('notOwnUnit');
    expect(code([a, a])).toBe('notOwnUnit');
    expect(code([a, 999])).toBe('notOwnUnit');
    expect(code([a, foreign])).toBe('notOwnUnit');
    expect(code([a, ship])).toBe('landUnitsOnly');
    expect(code([a, passenger])).toBe('passengerCannotAct');
  });
});

describe('leaving and cancelling', () => {
  it('a manual move takes one unit out; the others march on', () => {
    const s = richState(OPEN);
    const ids = [1, 2, 3].map((row) => addUnit(s, 'spearman', at(0, row)));
    let r = march(s, ids, at(12, 2)).state;
    r = act(r, { type: 'endTurn' });
    unitOf(r, ids[0]).movesLeft = 2;
    const step = reachableTiles(r, ids[0])[0].hex;
    r = act(r, { type: 'move', unitId: ids[0], to: step });
    expect(unitOf(r, ids[0]).order).toBeNull();
    r = act(r, { type: 'endTurn' });
    expect(unitOf(r, ids[1]).order).not.toBeNull();
    expect(unitOf(r, ids[2]).order).not.toBeNull();
  });

  it('cancelGroupOrder ends all of them', () => {
    const s = richState(OPEN);
    const ids = army(s, ['spearman', 'spearman']);
    const r = march(s, ids, at(12, 2)).state;
    const group = unitOf(r, ids[0]).order!.group!;
    expect(unitOf(r, ids[1]).order!.group).toBe(group);
    const done = act(r, { type: 'cancelGroupOrder', group });
    expect(done.units.every((u) => !u.order)).toBe(true);
    expect(errorOf(done, { type: 'cancelGroupOrder', group })).toBe('notOwnUnit');
  });

  it('is deterministic and survives JSON', () => {
    const s = richState(OPEN);
    const ids = army(s, ['spearman', 'horseman', 'archer']);
    const play = (start: GameState) => {
      let r = march(start, ids, at(12, 1)).state;
      r = JSON.parse(JSON.stringify(r)) as GameState;
      return act(act(r, { type: 'endTurn' }), { type: 'endTurn' });
    };
    expect(play(s)).toEqual(play(s));
  });
});

describe('armyAround', () => {
  it('picks the unit and the soldiers near it', () => {
    const s = richState([ROW, ROW, 'pppppppppppppppp', 'cccccccccccccccc']);
    addCity(s, at(3, 1), { radius: 0 });
    const me = addUnit(s, 'spearman', at(2, 1));
    const near = addUnit(s, 'archer', at(4, 1));
    const guard = addUnit(s, 'hoplite', at(3, 1));
    const scout = addUnit(s, 'scout', at(1, 1));
    const settler = addUnit(s, 'settler', at(2, 0));
    const ship = addUnit(s, 'trireme', at(2, 3));
    const passenger = addUnit(s, 'spearman', at(2, 3));
    unitOf(s, passenger).aboard = ship;
    addUnit(s, 'spearman', at(9, 1)); // too far
    expect(armyAround(s, me)).toEqual([me, near]);
    expect(armyAround(s, guard)).toEqual([me, near, guard]);
    expect(canJoinArmy(s, 0, scout)).toBe(true);
    expect(canJoinArmy(s, 0, settler)).toBe(true);
    expect(canJoinArmy(s, 0, ship)).toBe(false);
    expect(canJoinArmy(s, 0, passenger)).toBe(false);
    expect(armyAround(s, ship)).toEqual([]);
  });
});

describe('armyAround: clusters', () => {
  it('chains from unit to unit, up to the maximum spread', () => {
    const s = richState(OPEN);
    const ids = [0, 2, 4, 5, 6, 8].map((c) => addUnit(s, 'spearman', at(c, 2)));
    expect(armyAround(s, ids[0])).toEqual(ids.slice(0, 4));
    expect(armyAround(s, ids[2])).toEqual(ids);
  });

  it('a gap or a unit on guard breaks the chain; a tapped guard is picked', () => {
    const s = richState(OPEN);
    const a = addUnit(s, 'spearman', at(0, 2));
    const b = addUnit(s, 'spearman', at(2, 2));
    const c = addUnit(s, 'spearman', at(4, 2));
    addUnit(s, 'spearman', at(9, 2));
    const guarded = act(s, { type: 'setGuard', unitId: b, on: true });
    expect(armyAround(guarded, a)).toEqual([a]);
    expect(armyAround(guarded, b)).toEqual([a, b, c]);
  });

  it('a unit on a group order picks its group and the waiting soldiers around it', () => {
    const s = richState(OPEN);
    const ids = army(s, ['spearman', 'scout']);
    const spare = addUnit(s, 'spearman', at(2, 3));
    const other = addUnit(s, 'spearman', at(0, 3));
    let r = march(s, ids, at(12, 2)).state;
    r = march(r, [other], at(12, 4)).state;
    expect(armyAround(r, ids[0])).toEqual([...ids, spare].sort((a, b) => a - b));
  });
});

describe('a shot kills a marching unit', () => {
  /** Three spearmen marching; a tower of the passive enemy reaches the weak rear one. */
  function ambush(intoFire: boolean) {
    const s = richState([ROW, ROW, ROW, ROW, ROW]);
    addPlayer1(s);
    const ids = [0, 1, 2].map((c) => addUnit(s, 'spearman', at(c, 0)));
    const started = march(s, ids, at(13, 0)).state;
    unitOf(started, ids[0]).hp = 1;
    if (intoFire) for (const id of ids) unitOf(started, id).order!.intoFire = true;
    addBuilding(started, 'borderTower', at(1, 2), 1);
    return { r: act(started, { type: 'endTurn' }), ids };
  }

  it('stops the whole army with one report', () => {
    const { r, ids } = ambush(false);
    expect(r.units.some((u) => u.id === ids[0])).toBe(false);
    expect(unitOf(r, ids[1]).order).toBeNull();
    expect(unitOf(r, ids[2]).order).toBeNull();
    expect(r.lastReport!.orders).toHaveLength(1);
    expect(r.lastReport!.orders[0]).toMatchObject({ outcome: 'underFire', units: 2 });
  });

  it('into fire on purpose: the others march on', () => {
    const { r, ids } = ambush(true);
    expect(r.units.some((u) => u.id === ids[0])).toBe(false);
    expect(unitOf(r, ids[1]).order).not.toBeNull();
    expect(unitOf(r, ids[2]).order).not.toBeNull();
    expect(r.lastReport!.orders).toEqual([]);
  });
});

describe('an attacking army lines up when it discovers more enemies', () => {
  const target = at(8, 3);
  const attackRows = Array<string>(7).fill(ROW);

  /** An enemy on the target (in view of an own scout) and an army west of it. */
  function siege(tiles: [number, number][], onTarget: 'unit' | 'nothing' | 'city' = 'unit') {
    const s = richState(attackRows);
    addPlayer1(s);
    if (onTarget === 'unit') addUnit(s, 'hoplite', target, { owner: 1 });
    if (onTarget === 'city') addCity(s, target, { owner: 1, radius: 0 });
    const ids = tiles.map(([c, r]) => addUnit(s, 'spearman', at(c, r)));
    // A lookout keeps the target in view if no unit of the army is close enough to see it.
    if (ids.every((id) => distance(hexOf(s, id), target) > 2)) addUnit(s, 'scout', at(8, 1));
    return { s, ids };
  }

  const NEAR: [number, number][] = [
    [6, 3],
    [5, 3],
    [6, 2],
    [6, 4],
    [5, 2],
    [5, 4],
    [4, 3],
    [3, 3],
  ];
  const BEHIND: [number, number][] = [
    [3, 3],
    [2, 3],
    [1, 3],
  ];

  const hide = (s: GameState) => [
    addUnit(s, 'archer', at(9, 2), { owner: 1 }),
    addUnit(s, 'archer', at(9, 4), { owner: 1 }),
  ];
  const endTurns = (s: GameState, n: number) => {
    let r = s;
    const reports = [];
    for (let i = 0; i < n; i++) {
      r = act(r, { type: 'endTurn' });
      reports.push(...r.lastReport!.orders);
    }
    return { r, reports };
  };

  it('one order brings everybody into position', () => {
    const { s, ids } = siege(NEAR);
    const archers = hide(s);
    const first = march(s, ids, target);
    expect(first.groupOutcome).toMatchObject({ outcome: 'underway', spotted: 2 });
    for (const id of ids.filter((id) => unitOf(first.state, id).order)) {
      expect(unitOf(first.state, id).order!.seenEnemies).toEqual(expect.arrayContaining(archers));
    }
    const { r, reports } = endTurns(first.state, 3);
    expect(reports.map((o) => o.outcome)).toEqual(['arrived']);
    expect(r.units.filter((u) => u.order)).toEqual([]);
    for (const id of ids) expect(distance(hexOf(r, id), target)).toBeLessThanOrEqual(2);
  });

  it.each(['nothing', 'city'] as const)('still stops with %s on the target', (onTarget) => {
    const { s, ids } = siege(NEAR, onTarget);
    hide(s);
    const first = march(s, ids, target);
    expect(first.groupOutcome).toMatchObject({ outcome: 'enemySpotted', spotted: 0 });
    expect(first.state.units.filter((u) => u.order)).toEqual([]);
  });

  it('still stops for a watchtower that is only remembered', () => {
    const { s, ids } = siege(BEHIND, 'nothing');
    s.units = s.units.filter((u) => u.type !== 'scout');
    // A tower without fire on the way does not matter here: the army walks into it knowingly.
    addBuilding(s, 'borderTower', target, 1);
    addUnit(s, 'archer', at(9, 2), { owner: 1 });
    const first = march(s, ids, target).state;
    expect(unitOf(first, ids[0]).order!.attack).toBeUndefined();
    const { reports } = endTurns(first, 3);
    expect(reports.map((o) => o.outcome)).toContain('enemySpotted');
  });

  it('a settler that marches on after the soldiers are done stops', () => {
    const { s, ids } = siege([[6, 3]]);
    const settler = addUnit(s, 'settler', at(3, 3));
    const { state } = march(s, [...ids, settler], target);
    expect(unitOf(state, settler).order!.attack).toBe(true);
    expect(unitOf(state, ids[0]).order).toBeNull();
    addUnit(state, 'archer', at(7, 1), { owner: 1 });
    const { r, reports } = endTurns(state, 4);
    expect(reports).toContainEqual(expect.objectContaining({ outcome: 'enemySpotted' }));
    expect(reports.map((o) => o.outcome)).not.toContain('moreEnemies');
    expect(distance(hexOf(r, settler), target)).toBeGreaterThan(1);
  });

  it('a watchtower in view counts as something to attack', () => {
    const { s, ids } = siege(NEAR, 'nothing');
    addBuilding(s, 'borderTower', target, 1);
    expect(unitOf(march(s, ids, target).state, ids[7]).order!.attack).toBe(true);
  });

  /** The army is on its way: the flag is set, the front is three tiles from the target. */
  function onTheWay() {
    const { s, ids } = siege(BEHIND);
    const state = march(s, ids, target).state;
    expect(unitOf(state, ids[1]).order!.attack).toBe(true);
    return { state, ids };
  }

  it('lines up over two turns, with one line in the report', () => {
    const { state, ids } = onTheWay();
    hide(state);
    const r = act(state, { type: 'endTurn' });
    expect(r.lastReport!.orders.filter((o) => o.outcome !== 'arrived')).toEqual([
      expect.objectContaining({ outcome: 'moreEnemies', enemies: 2 }),
    ]);
    expect(r.units.some((u) => ids.includes(u.id) && u.order)).toBe(true);
  });

  it('stops if the new enemy is seen too far from the target', () => {
    const { s, ids } = siege([
      [2, 3],
      [1, 3],
    ]);
    const state = march(s, ids, target).state;
    addUnit(state, 'archer', at(5, 2), { owner: 1 });
    const r = act(state, { type: 'endTurn' });
    expect(r.lastReport!.orders.map((o) => o.outcome)).toEqual(['enemySpotted']);
  });

  it('stops if the enemy it was sent at has left', () => {
    const { state } = onTheWay();
    state.units.find((u) => u.owner === 1)!.hex = at(15, 0);
    hide(state);
    const r = act(state, { type: 'endTurn' });
    expect(r.lastReport!.orders.map((o) => o.outcome)).toEqual(['enemySpotted']);
  });

  it('an order without the flag (old save) stops as before', () => {
    const { state, ids } = onTheWay();
    for (const id of ids) delete unitOf(state, id).order!.attack;
    hide(state);
    const r = act(state, { type: 'endTurn' });
    expect(r.lastReport!.orders.map((o) => o.outcome)).toEqual(['enemySpotted']);
  });

  it('being shot still stops it', () => {
    const { state, ids } = onTheWay();
    unitOf(state, ids[0]).order!.shot = true;
    const r = act(state, { type: 'endTurn' });
    expect(r.lastReport!.orders.map((o) => o.outcome)).toEqual(['underFire']);
  });

  it('newly discovered fire ahead still stops it', () => {
    const { state } = onTheWay();
    addBuilding(state, 'borderTower', at(9, 3), 1);
    const r = act(state, { type: 'endTurn' });
    expect(r.lastReport!.orders.map((o) => o.outcome)).toEqual(['fireAhead']);
  });

  it('an enemy attack still stops it', () => {
    const { state, ids } = onTheWay();
    const { q, r } = hexOf(state, ids[0]);
    const enemy = addUnit(state, 'spearman', { q: q + 1, r }, { owner: 1 });
    state.currentPlayer = 1;
    const after = act(state, { type: 'attack', unitId: enemy, targetId: ids[0] });
    expect(after.units.filter((u) => u.order)).toEqual([]);
  });

  it('a single order stops as before', () => {
    const { s } = siege([]);
    hide(s);
    const id = addUnit(s, 'spearman', at(5, 3));
    const r = run(s, { type: 'setOrder', unitId: id, to: at(8, 2) });
    expect(r.orderOutcome).toBe('enemySpotted');
  });
});
