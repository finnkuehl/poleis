import { describe, expect, it } from 'vitest';
import { applyAction, type Action } from '../actions';
import { GOOD_IDS, TERRAIN, UNITS, type Stock, type UnitId } from '../../data';
import { distance, hexEquals, reachable, type Hex } from '../hex';
import { hexAtIndex, inBounds, terrainAt, tileIndex } from '../map';
import type { GameState } from '../state';
import { addCity, addUnit, at, makeTestState } from '../testing';
import { planMoveOrder } from './orders';
import { updateExplored } from './vision';

const ROW = 'pppppppppp';

/** Applies an action that must succeed. */
function act(s: GameState, a: Action): GameState {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`Action failed: ${r.error.code}`);
  return r.state;
}

/** A state with plenty of goods so that upkeep never kills a unit. */
function richState(rows: string[]): GameState {
  const s = makeTestState(rows);
  const goods = {} as Stock;
  for (const id of GOOD_IDS) goods[id] = 1000;
  s.players[0].goods = goods;
  return s;
}

/** Adds player 1 with a far-away city (a player without a city would be out of the game). */
const addPlayer1 = (s: GameState) => {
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
};

const unitOf = (s: GameState, id: number) => s.units.find((u) => u.id === id)!;

describe('planMoveOrder', () => {
  it('splits the walk into turns (scout, 3 moves per turn)', () => {
    const s = makeTestState([ROW]);
    const id = addUnit(s, 'scout', at(0, 0));
    const r = planMoveOrder(s, id, at(7, 0));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.path).toHaveLength(8);
    expect(r.plan.stops).toEqual([
      { hex: at(3, 0), turn: 0 },
      { hex: at(6, 0), turn: 1 },
      { hex: at(7, 0), turn: 2 },
    ]);
    expect(r.plan.turns).toBe(2);
  });

  it('has no turn-0 stop if the unit cannot move this turn', () => {
    const s = makeTestState([ROW]);
    const id = addUnit(s, 'scout', at(0, 0), { movesLeft: 0, hasMoved: true });
    const r = planMoveOrder(s, id, at(3, 0));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.stops).toEqual([{ hex: at(3, 0), turn: 1 }]);
    expect(r.plan.turns).toBe(1);
  });

  it('1-tile rule: a spearman crosses forest one tile per turn', () => {
    const s = makeTestState(['pfffp']);
    const id = addUnit(s, 'spearman', at(0, 0));
    const r = planMoveOrder(s, id, at(4, 0));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.stops.map((x) => x.turn)).toEqual([0, 1, 2, 3]);
    expect(r.plan.stops.map((x) => x.hex)).toEqual([at(1, 0), at(2, 0), at(3, 0), at(4, 0)]);
  });

  it('reports errors', () => {
    const s = makeTestState(['pppcpp']);
    const id = addUnit(s, 'scout', at(0, 0));
    const code = (to: ReturnType<typeof at>) => {
      const r = planMoveOrder(s, id, to);
      return r.ok ? 'ok' : r.error.code;
    };
    expect(code(at(0, 0))).toBe('noPath');
    expect(code(at(3, 0))).toBe('noPath'); // water
    expect(code(at(20, 0))).toBe('noPath'); // out of bounds
    s.players[0].explored[tileIndex(s.map, at(2, 0))] = false;
    expect(code(at(2, 0))).toBe('ok'); // not explored: allowed, the route is a guess
    s.players[0].explored[tileIndex(s.map, at(2, 0))] = true;
    addUnit(s, 'spearman', at(2, 0), { owner: 1 });
    expect(code(at(2, 0))).toBe('destinationOccupied');
    expect(planMoveOrder(s, 999, at(2, 0))).toEqual({ ok: false, error: { code: 'notOwnUnit' } });
  });

  it('rejects an order for a foreign unit', () => {
    const s = makeTestState([ROW]);
    const id = addUnit(s, 'scout', at(0, 0), { owner: 1 });
    const r = applyAction(s, { type: 'setOrder', unitId: id, to: at(3, 0) });
    expect(r).toEqual({ ok: false, error: { code: 'notOwnUnit' } });
  });
});

describe('setOrder action and endTurn', () => {
  it('walks right away and continues each turn until it arrives', () => {
    let s = richState([ROW]);
    const id = addUnit(s, 'scout', at(0, 0));
    s = act(s, { type: 'setOrder', unitId: id, to: at(7, 0) });
    expect(unitOf(s, id).hex).toEqual(at(3, 0));
    expect(unitOf(s, id).order).not.toBeNull();
    s = act(s, { type: 'endTurn' });
    expect(unitOf(s, id).hex).toEqual(at(6, 0));
    expect(s.lastReport?.orders).toEqual([]);
    s = act(s, { type: 'endTurn' });
    expect(unitOf(s, id).hex).toEqual(at(7, 0));
    expect(unitOf(s, id).order).toBeNull();
    expect(s.lastReport?.orders).toEqual([{ unitId: id, unitType: 'scout', outcome: 'arrived' }]);
  });

  it('stops with "blocked" when a unit stands in the way', () => {
    let s = richState([ROW]);
    const id = addUnit(s, 'scout', at(0, 0));
    s = act(s, { type: 'setOrder', unitId: id, to: at(7, 0) });
    // Three own units in a row: too many to walk through in one turn.
    for (const col of [4, 5, 6]) addUnit(s, 'spearman', at(col, 0));
    s = act(s, { type: 'endTurn' });
    expect(unitOf(s, id).order).toBeNull();
    expect(unitOf(s, id).hex).toEqual(at(3, 0));
    expect(s.lastReport?.orders).toEqual([{ unitId: id, unitType: 'scout', outcome: 'blocked' }]);
  });
});

describe('enemies', () => {
  it('an enemy that was already visible does not stop the walk', () => {
    let s = richState([ROW, ROW, ROW]);
    addPlayer1(s);
    const id = addUnit(s, 'scout', at(0, 1));
    addUnit(s, 'spearman', at(1, 0), { owner: 1 });
    s = act(s, { type: 'setOrder', unitId: id, to: at(8, 1) });
    expect(unitOf(s, id).hex).not.toEqual(at(0, 1));
    expect(unitOf(s, id).order).not.toBeNull();
    for (let i = 0; i < 5 && unitOf(s, id).order; i++) s = act(s, { type: 'endTurn' });
    expect(unitOf(s, id).hex).toEqual(at(8, 1));
    expect(s.lastReport?.orders.at(-1)?.outcome).toBe('arrived');
  });

  it('an enemy that comes into sight stops the unit where it first sees it', () => {
    let s = richState([ROW + 'pp']);
    addPlayer1(s);
    const id = addUnit(s, 'scout', at(0, 0));
    addUnit(s, 'spearman', at(8, 0), { owner: 1 });
    s = act(s, { type: 'setOrder', unitId: id, to: at(7, 0) });
    expect(unitOf(s, id).hex).toEqual(at(3, 0));
    s = act(s, { type: 'endTurn' });
    // Vision is 2 tiles: the enemy on col 8 is first seen from col 6.
    expect(unitOf(s, id).hex).toEqual(at(6, 0));
    expect(unitOf(s, id).order).toBeNull();
    expect(s.lastReport?.orders).toEqual([
      { unitId: id, unitType: 'scout', outcome: 'enemySpotted' },
    ]);
  });

  it('an enemy that moves into sight between turns stops the unit before it walks', () => {
    let s = richState([ROW]);
    addPlayer1(s);
    const id = addUnit(s, 'scout', at(0, 0));
    s = act(s, { type: 'setOrder', unitId: id, to: at(8, 0) });
    addUnit(s, 'spearman', at(5, 0), { owner: 1 });
    s = act(s, { type: 'endTurn' });
    expect(unitOf(s, id).hex).toEqual(at(3, 0));
    expect(s.lastReport?.orders).toEqual([
      { unitId: id, unitType: 'scout', outcome: 'enemySpotted' },
    ]);
  });
});

describe('fog of war', () => {
  it('an unseen enemy does not change the planned path (no information leak)', () => {
    const without = makeTestState([ROW]);
    const idA = addUnit(without, 'scout', at(0, 0));
    const withEnemy = makeTestState([ROW]);
    const idB = addUnit(withEnemy, 'scout', at(0, 0));
    addUnit(withEnemy, 'spearman', at(6, 0), { owner: 1 });
    const a = planMoveOrder(without, idA, at(8, 0));
    const b = planMoveOrder(withEnemy, idB, at(8, 0));
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(b.plan.path).toEqual(a.plan.path);
  });

  it('the walk stops in front of an unseen enemy as soon as it is seen', () => {
    let s = richState([ROW]);
    addPlayer1(s);
    const id = addUnit(s, 'scout', at(0, 0));
    addUnit(s, 'spearman', at(6, 0), { owner: 1 });
    s = act(s, { type: 'setOrder', unitId: id, to: at(8, 0) });
    s = act(s, { type: 'endTurn' });
    // It sees the enemy from col 4 (distance 2), long before it could bump into it.
    expect(unitOf(s, id).hex).toEqual(at(4, 0));
    expect(s.lastReport?.orders[0].outcome).toBe('enemySpotted');
  });
});

/** A state where the player has explored only what the units see right now. */
function foggyState(rows: string[]): GameState {
  const s = makeTestState(rows, { explored: false });
  const goods = {} as Stock;
  for (const id of GOOD_IDS) goods[id] = 1000;
  s.players[0].goods = goods;
  return s;
}

describe('orders into unexplored land', () => {
  it('accepts an unexplored target, plans over assumed tiles and flags the turns as a guess', () => {
    const s = foggyState(['pppppppppppp']);
    const id = addUnit(s, 'scout', at(0, 0));
    updateExplored(s, 0);
    const r = planMoveOrder(s, id, at(9, 0));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.guess).toBe(true);
    expect(r.plan.turns).toBe(2); // 9 steps (2 known, 7 assumed at cost 1), 3 per turn
    // An order within known land is not a guess.
    const known = planMoveOrder(s, id, at(2, 0));
    expect(known.ok).toBe(true);
    if (known.ok) expect(known.plan.guess).toBe(false);
  });

  it('walks into the fog and arrives', () => {
    let s = foggyState(['pppppppppppp']);
    const id = addUnit(s, 'scout', at(0, 0));
    updateExplored(s, 0);
    s = act(s, { type: 'setOrder', unitId: id, to: at(9, 0) });
    for (let i = 0; i < 4 && unitOf(s, id).order; i++) s = act(s, { type: 'endTurn' });
    expect(unitOf(s, id).hex).toEqual(at(9, 0));
    expect(unitOf(s, id).order).toBeNull();
  });

  it('re-plans around a mountain that is revealed on the way', () => {
    let s = foggyState(['pppmpppp', 'pppppppp', 'pppppppp']);
    const id = addUnit(s, 'scout', at(0, 0));
    updateExplored(s, 0);
    // The first guess runs straight through the (still hidden) mountain.
    const first = planMoveOrder(s, id, at(7, 0));
    expect(first.ok && first.plan.path.some((h) => h.q === at(3, 0).q && h.r === at(3, 0).r)).toBe(
      true,
    );
    s = act(s, { type: 'setOrder', unitId: id, to: at(7, 0) });
    let outcome: string | undefined;
    for (let i = 0; i < 6 && unitOf(s, id).order; i++) {
      s = act(s, { type: 'endTurn' });
      outcome = s.lastReport?.orders.find((o) => o.unitId === id)?.outcome;
    }
    // The walk went around it and arrived instead of stopping.
    expect(unitOf(s, id).hex).toEqual(at(7, 0));
    expect(outcome).toBe('arrived');
  });

  it('stops with "blocked" when a revealed wall leaves no way', () => {
    let s = foggyState(['pppmpppp', 'pppmpppp', 'pppmpppp']);
    const id = addUnit(s, 'scout', at(0, 1));
    updateExplored(s, 0);
    s = act(s, { type: 'setOrder', unitId: id, to: at(6, 1) });
    const unit = unitOf(s, id);
    expect(unit.order).toBeNull();
    expect(unit.hex.q).toBeLessThan(at(3, 1).q);
  });

  it('stops when the unexplored target itself turns out impassable', () => {
    let s = foggyState(['ppppppmp']);
    const id = addUnit(s, 'scout', at(0, 0));
    updateExplored(s, 0);
    s = act(s, { type: 'setOrder', unitId: id, to: at(6, 0) });
    s = act(s, { type: 'endTurn' });
    expect(unitOf(s, id).order).toBeNull();
    expect(unitOf(s, id).hex).not.toEqual(at(6, 0));
    expect(s.lastReport?.orders[0].outcome).toBe('blocked');
  });

  it('never uses hidden terrain: states differing in an unexplored tile plan the same', () => {
    const open = foggyState(['pppppppppp', 'pppppppppp']);
    const walled = foggyState(['pppppppmpp', 'pppppppppp']);
    const a = addUnit(open, 'scout', at(0, 0));
    const b = addUnit(walled, 'scout', at(0, 0));
    updateExplored(open, 0);
    updateExplored(walled, 0);
    const pa = planMoveOrder(open, a, at(9, 0));
    const pb = planMoveOrder(walled, b, at(9, 0));
    expect(pa.ok && pb.ok).toBe(true);
    if (pa.ok && pb.ok) expect(pb.plan).toEqual(pa.plan);
  });
});

describe('ending an order', () => {
  it('a manual move clears the order', () => {
    let s = richState([ROW]);
    const id = addUnit(s, 'scout', at(0, 0));
    s = act(s, { type: 'setOrder', unitId: id, to: at(8, 0) });
    s = act(s, { type: 'endTurn' });
    // The walk used up the moves; give them back for the manual move.
    Object.assign(unitOf(s, id), { movesLeft: 3, hasMoved: false });
    s = act(s, { type: 'move', unitId: id, to: at(7, 0) });
    expect(unitOf(s, id).order).toBeNull();
  });

  it('cancelOrder clears the order (also if there is none)', () => {
    let s = richState([ROW]);
    const id = addUnit(s, 'scout', at(0, 0));
    s = act(s, { type: 'setOrder', unitId: id, to: at(8, 0) });
    s = act(s, { type: 'cancelOrder', unitId: id });
    expect(unitOf(s, id).order).toBeNull();
    s = act(s, { type: 'cancelOrder', unitId: id });
    const foreign = addUnit(s, 'scout', at(0, 0), { owner: 1 });
    expect(applyAction(s, { type: 'cancelOrder', unitId: foreign })).toEqual({
      ok: false,
      error: { code: 'notOwnUnit' },
    });
  });

  it('an attack on a unit with an order clears it', () => {
    let s = richState([ROW]);
    addPlayer1(s);
    const id = addUnit(s, 'scout', at(0, 0), { hp: 100 });
    s = act(s, { type: 'setOrder', unitId: id, to: at(8, 0) });
    const attacker = addUnit(s, 'spearman', at(4, 0), { owner: 1 });
    s.currentPlayer = 1;
    s = act(s, { type: 'attack', unitId: attacker, targetId: id });
    expect(unitOf(s, id).order).toBeNull();
  });
});

describe('determinism and capture', () => {
  it('same setup and actions give the same state', () => {
    const run = () => {
      let s = richState([ROW, ROW]);
      const id = addUnit(s, 'scout', at(0, 0));
      s = act(s, { type: 'setOrder', unitId: id, to: at(9, 1) });
      s = act(s, { type: 'endTurn' });
      s = act(s, { type: 'endTurn' });
      return act(s, { type: 'endTurn' });
    };
    expect(run()).toEqual(run());
  });

  it('a unit that arrives on an enemy city center starts capturing', () => {
    let s = richState([ROW]);
    addPlayer1(s);
    const city = addCity(s, at(5, 0), { owner: 1 });
    const id = addUnit(s, 'spearman', at(0, 0));
    s = act(s, { type: 'setOrder', unitId: id, to: at(5, 0) });
    for (let i = 0; i < 6 && unitOf(s, id).order; i++) s = act(s, { type: 'endTurn' });
    expect(unitOf(s, id).hex).toEqual(at(5, 0));
    expect(unitOf(s, id).capturing).toBe(city);
  });
});

describe('knownOnly planning (AI reachability)', () => {
  it('finds no way over an unexplored gap, while the normal plan guesses one', () => {
    const s = foggyState(['pppppppp']);
    const id = addUnit(s, 'scout', at(0, 0));
    updateExplored(s, 0);
    // Make the far shore known but leave the tiles between unexplored.
    s.players[0].explored[tileIndex(s.map, at(7, 0))] = true;
    expect(planMoveOrder(s, id, at(7, 0)).ok).toBe(true);
    const known = planMoveOrder(s, id, at(7, 0), { knownOnly: true });
    expect(known).toEqual({ ok: false, error: { code: 'noPath' } });
    // An unexplored target is not known either.
    expect(planMoveOrder(s, id, at(6, 0), { knownOnly: true }).ok).toBe(false);
    // Over explored tiles it works.
    expect(planMoveOrder(s, id, at(2, 0), { knownOnly: true }).ok).toBe(true);
  });
});

describe('walking through own units on an order', () => {
  const WALL = 'm'.repeat(12);
  const PASS = 'p'.repeat(12);

  /** A spearman at the start of a one-tile pass, own units at `friends`. */
  function inPass(friends: number[]) {
    const s = richState([WALL, PASS, WALL]);
    const id = addUnit(s, 'spearman', at(0, 1));
    for (const col of friends) addUnit(s, 'spearman', at(col, 1));
    return { s, id };
  }

  /** Orders the unit; the preview must say where it stands after every turn. */
  function walkAsPlanned(s: GameState, id: number, to: Hex) {
    const planned = planMoveOrder(s, id, to);
    if (!planned.ok) throw new Error(planned.error.code);
    const others = s.units.filter((u) => u.id !== id).map((u) => u.hex);
    for (const stop of planned.plan.stops) {
      expect(others.some((h) => hexEquals(h, stop.hex))).toBe(false);
    }
    let state = act(s, { type: 'setOrder', unitId: id, to });
    let here = unitOf(s, id).hex;
    for (let turn = 0; turn <= planned.plan.turns; turn++) {
      if (turn > 0) state = act(state, { type: 'endTurn' });
      here = planned.plan.stops.find((x) => x.turn === turn)?.hex ?? here;
      expect({ turn, hex: unitOf(state, id).hex }).toEqual({ turn, hex: here });
    }
    expect(unitOf(state, id).order).toBeNull();
    return planned.plan;
  }

  it('goes through a one-tile pass held by an own unit, waiting if it must', () => {
    const { s, id } = inPass([3]);
    // 2 tiles up to the unit, then the leap costs a whole turn of its own.
    const plan = walkAsPlanned(s, id, at(8, 1));
    expect(plan.stops.map((x) => x.hex)).toEqual([at(2, 1), at(4, 1), at(6, 1), at(8, 1)]);
  });

  it.each([
    [at(0, 2), at(1, 0), at(3, 0)],
    [at(0, 1), at(2, 0), at(4, 0)],
  ])('takes free tiles over walking through an own unit at the same cost', (from, friend, to) => {
    const s = richState(Array<string>(3).fill('ppppppp'));
    const id = addUnit(s, 'spearman', from);
    addUnit(s, 'hoplite', friend);
    let state = act(s, { type: 'setOrder', unitId: id, to });
    state = act(state, { type: 'endTurn' });
    expect(unitOf(state, id).hex).toEqual(to);
  });

  it('still walks through an own unit where that is really shorter', () => {
    const s = richState([PASS, PASS, PASS]);
    const id = addUnit(s, 'spearman', at(0, 1));
    addUnit(s, 'spearman', at(1, 1));
    const planned = planMoveOrder(s, id, at(2, 1));
    expect(planned.ok && planned.plan.path).toEqual([at(0, 1), at(1, 1), at(2, 1)]);
    const state = act(s, { type: 'setOrder', unitId: id, to: at(2, 1) });
    expect(unitOf(state, id).hex).toEqual(at(2, 1));
  });

  it('with too few points left it waits and leaps next turn', () => {
    const { s, id } = inPass([2]);
    // One step, then 1 point left: not enough for the leap (cost 2).
    let state = act(s, { type: 'setOrder', unitId: id, to: at(5, 1) });
    expect(unitOf(state, id)).toMatchObject({ hex: at(1, 1), movesLeft: 1 });
    expect(unitOf(state, id).order).not.toBeNull();
    state = act(state, { type: 'endTurn' });
    expect(unitOf(state, id).hex).toEqual(at(3, 1));
  });

  it('three own units in a row are too many: no path, or the way around', () => {
    const { s, id } = inPass([3, 4, 5]);
    expect(planMoveOrder(s, id, at(8, 1))).toEqual({ ok: false, error: { code: 'noPath' } });

    const t = richState([WALL, PASS, PASS]);
    const other = addUnit(t, 'spearman', at(0, 1));
    for (const col of [3, 4, 5]) addUnit(t, 'spearman', at(col, 1));
    const plan = walkAsPlanned(t, other, at(8, 1));
    expect(plan.path.some((h) => hexEquals(h, at(4, 1)))).toBe(false);
  });

  it('a new enemy seen during a leap: the unit lands behind its friend and stops', () => {
    const s = richState([WALL, PASS, WALL]);
    s.map.tiles[tileIndex(s.map, at(5, 0))] = 'plains';
    addPlayer1(s);
    const id = addUnit(s, 'spearman', at(0, 1));
    addUnit(s, 'spearman', at(3, 1));
    let state = act(s, { type: 'setOrder', unitId: id, to: at(8, 1) });
    expect(unitOf(state, id).hex).toEqual(at(2, 1));
    // Out of sight from here, in sight from the friend's tile.
    addUnit(state, 'spearman', at(5, 0), { owner: 1 });
    state = act(state, { type: 'endTurn' });
    expect(unitOf(state, id).hex).toEqual(at(4, 1));
    expect(unitOf(state, id).order).toBeNull();
    expect(state.lastReport!.orders.map((o) => o.outcome)).toEqual(['enemySpotted']);
  });
});

describe('single orders through crowds of own units', () => {
  const random = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

  /** Cheapest cost between two tiles with every unit out of the way (a lower bound). */
  const atLeast = (s: GameState, from: Hex, to: Hex) =>
    hexEquals(from, to)
      ? 0
      : reachable(
          from,
          (_a, b) => {
            if (!inBounds(s.map, b)) return null;
            const terrain = terrainAt(s.map, b);
            return terrain ? TERRAIN[terrain].moveCost : null;
          },
          10,
        ).find((r) => hexEquals(r.hex, to))!.cost;

  it('every order ends, nobody shares a tile or outruns its movement', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rnd = random(seed * 7919 + 1);
      const rows = Array.from({ length: 8 }, () =>
        Array.from({ length: 12 }, () => {
          const x = rnd();
          return x < 0.25 ? 'm' : x < 0.35 ? 'f' : 'p';
        }).join(''),
      );
      let s = richState(rows);
      const free: Hex[] = s.map.tiles.flatMap((t, i) =>
        TERRAIN[t].moveCost === null ? [] : [hexAtIndex(s.map, i)],
      );
      const take = () => free.splice(Math.floor(rnd() * free.length), 1)[0];
      const types: UnitId[] = ['spearman', 'horseman', 'settler', 'scout'];
      const ids = Array.from({ length: 24 }, (_, i) => addUnit(s, types[i % 4], take()));
      for (const id of ids.slice(0, 6)) {
        const to = hexAtIndex(s.map, Math.floor(rnd() * s.map.tiles.length));
        const r = applyAction(s, { type: 'setOrder', unitId: id, to });
        if (r.ok) s = r.state;
      }
      for (let turn = 0; turn < 40 && s.units.some((u) => u.order); turn++) {
        const before = new Map(s.units.map((u) => [u.id, u.hex]));
        for (const u of s.units) u.hp = UNITS[u.type].hp;
        s = act(s, { type: 'endTurn' });
        const tiles = new Set(s.units.map((u) => tileIndex(s.map, u.hex)));
        expect({ seed, shared: s.units.length - tiles.size }).toEqual({ seed, shared: 0 });
        for (const u of s.units) {
          const cost = atLeast(s, before.get(u.id)!, u.hex);
          const spent = UNITS[u.type].movement - u.movesLeft;
          // A single step may cost more than the unit has (1-tile rule).
          if (cost > spent)
            expect({ seed, step: distance(before.get(u.id)!, u.hex) }).toEqual({ seed, step: 1 });
        }
      }
      expect({ seed, open: s.units.filter((u) => u.order).length }).toEqual({ seed, open: 0 });
    }
  }, 30000);
});
