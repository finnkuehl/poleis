import { describe, expect, it } from 'vitest';
import { applyAction } from '../actions';
import { hexEquals } from '../hex';
import { addBuilding, addRoad, addUnit, at, makeTestState } from '../testing';
import { tileIndex } from '../map';
import { reachableTiles } from './movement';
import { isVisible } from './vision';

type State = ReturnType<typeof makeTestState>;
const costTo = (s: State, id: number, col: number, row = 0) =>
  reachableTiles(s, id).find((r) => hexEquals(r.hex, at(col, row)))?.cost;

describe('reachableTiles', () => {
  it('plains cost 1 per tile, scout (3 moves) goes 3 tiles', () => {
    const s = makeTestState(['pppppppp']);
    const id = addUnit(s, 'scout', at(0, 0));
    expect(costTo(s, id, 3)).toBe(3);
    expect(costTo(s, id, 4)).toBeUndefined();
  });

  it('forest costs 2: scout can go plains + forest', () => {
    const s = makeTestState(['ppfpp']);
    const id = addUnit(s, 'scout', at(0, 0));
    expect(costTo(s, id, 2)).toBe(3);
    expect(costTo(s, id, 3)).toBeUndefined();
  });

  it('roads halve the cost (minimum 0.5)', () => {
    const s = makeTestState(['pppppp']);
    for (const c of [1, 2, 3, 4]) addRoad(s, at(c, 0));
    const id = addUnit(s, 'scout', at(0, 0));
    expect(costTo(s, id, 1)).toBe(0.5);
    expect(costTo(s, id, 4)).toBe(2);
    expect(costTo(s, id, 5)).toBe(3);
  });

  it('water and mountains block', () => {
    const s = makeTestState(['pmpcp']);
    const id = addUnit(s, 'scout', at(0, 0));
    expect(costTo(s, id, 1)).toBeUndefined();
    const t = makeTestState(['ppcpp']);
    const id2 = addUnit(t, 'scout', at(1, 0));
    expect(costTo(t, id2, 2)).toBeUndefined();
    expect(costTo(t, id2, 3)).toBeUndefined();
  });

  it('another unit blocks its tile', () => {
    const s = makeTestState(['ppp']);
    const id = addUnit(s, 'scout', at(0, 0));
    addUnit(s, 'spearman', at(1, 0), { owner: 1 });
    expect(costTo(s, id, 1)).toBeUndefined();
  });

  it('1-tile rule: a 1-move unit (settler) may enter forest/hills once, then has 0 moves', () => {
    const s = makeTestState(['pfh']);
    const id = addUnit(s, 'settler', at(0, 0));
    expect(costTo(s, id, 1)).toBe(2);
    const res = applyAction(s, { type: 'move', unitId: id, to: at(1, 0) });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const u = res.state.units[0];
    expect(u.movesLeft).toBe(0);
    expect(u.hasMoved).toBe(true);
    expect(u.acted).toBe(true);
    expect(reachableTiles(res.state, id)).toEqual([]);
    // The rule does not apply to a second step.
    expect(costTo(s, id, 2)).toBeUndefined();
  });
});

describe('infantry (2 movement)', () => {
  it.each(['spearman', 'archer', 'hoplite'] as const)('%s walks 2 plains tiles', (type) => {
    const s = makeTestState(['ppppp']);
    const id = addUnit(s, type, at(0, 0));
    expect(costTo(s, id, 2)).toBe(2);
    expect(costTo(s, id, 3)).toBeUndefined();
  });

  it.each(['f', 'h'])('walks 1 %s tile', (terrain) => {
    const s = makeTestState([`p${terrain}pp`]);
    const id = addUnit(s, 'spearman', at(0, 0));
    expect(costTo(s, id, 1)).toBe(2);
    expect(costTo(s, id, 2)).toBeUndefined();
  });

  it('walks 4 road tiles on plains', () => {
    const s = makeTestState(['pppppp']);
    for (const c of [1, 2, 3, 4, 5]) addRoad(s, at(c, 0));
    const id = addUnit(s, 'spearman', at(0, 0));
    expect(costTo(s, id, 4)).toBe(2);
    expect(costTo(s, id, 5)).toBeUndefined();
  });
});

describe('move action', () => {
  it('moves, pays the cost and does not mutate the input', () => {
    const s = makeTestState(['pppp']);
    const id = addUnit(s, 'scout', at(0, 0));
    const res = applyAction(s, { type: 'move', unitId: id, to: at(2, 0) });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.units[0]).toMatchObject({ hex: at(2, 0), movesLeft: 1, hasMoved: true });
    expect(s.units[0].hex).toEqual(at(0, 0));
  });

  it('errors for foreign or unknown units and unreachable targets', () => {
    const s = makeTestState(['pppppp']);
    // A settler moves only 1.
    const own = addUnit(s, 'settler', at(0, 0));
    const foreign = addUnit(s, 'spearman', at(3, 0), { owner: 1 });
    const unknown = applyAction(s, { type: 'move', unitId: 99, to: at(1, 0) });
    expect(unknown.ok === false && unknown.error.code).toBe('notOwnUnit');
    const other = applyAction(s, { type: 'move', unitId: foreign, to: at(4, 0) });
    expect(other.ok === false && other.error.code).toBe('notOwnUnit');
    const far = applyAction(s, { type: 'move', unitId: own, to: at(2, 0) });
    expect(far.ok === false && far.error.code).toBe('cannotReach');
  });
});

describe('fog and unseen units', () => {
  it('never reaches unexplored tiles', () => {
    const s = makeTestState(['pppppp'], { explored: false });
    const id = addUnit(s, 'scout', at(0, 0));
    for (const c of [0, 1, 2]) s.players[0].explored[tileIndex(s.map, at(c, 0))] = true;
    const tiles = reachableTiles(s, id).map((r) => r.hex);
    expect(tiles).toHaveLength(2);
    expect(tiles.some((h) => hexEquals(h, at(3, 0)))).toBe(false);
  });

  it('a hidden enemy is skipped in the display reach but blocks the move', () => {
    // Own scout at 0, enemy at 3 (explored but out of sight: scout vision is 2... use far tile).
    const s = makeTestState(['pppppppppp']);
    const id = addUnit(s, 'scout', at(0, 0), { hasMoved: true, movesLeft: 3 });
    const enemy = addUnit(s, 'spearman', at(3, 0), { owner: 1 });
    expect(isVisible(s, 0, at(3, 0))).toBe(false);
    expect(costTo(s, id, 3)).toBeUndefined();
    const shown = reachableTiles(s, id, { ignoreHiddenUnits: true });
    expect(shown.some((r) => hexEquals(r.hex, at(3, 0)))).toBe(true);
    const res = applyAction(s, { type: 'move', unitId: id, to: at(3, 0) });
    expect(res.ok === false && res.error.code).toBe('blockedByUnseen');
    expect(s.units.find((u) => u.id === enemy)).toBeDefined();
  });

  it('a visible enemy blocks normally, also in the display reach', () => {
    const s = makeTestState(['pppppp']);
    const id = addUnit(s, 'scout', at(0, 0));
    addUnit(s, 'spearman', at(1, 0), { owner: 1 });
    expect(isVisible(s, 0, at(1, 0))).toBe(true);
    const shown = reachableTiles(s, id, { ignoreHiddenUnits: true });
    expect(shown.some((r) => hexEquals(r.hex, at(1, 0)))).toBe(false);
    const res = applyAction(s, { type: 'move', unitId: id, to: at(1, 0) });
    expect(res.ok === false && res.error.code).toBe('cannotReach');
  });

  it('a unit that has attacked reaches nothing', () => {
    const s = makeTestState(['pppp']);
    const id = addUnit(s, 'spearman', at(0, 0), { attacked: true });
    expect(reachableTiles(s, id)).toEqual([]);
  });
});

describe('walking through own units', () => {
  it('a soldier passes one own unit on plains; the unit itself is not offered', () => {
    const s = makeTestState(['ppppp']);
    const id = addUnit(s, 'spearman', at(0, 0));
    addUnit(s, 'spearman', at(1, 0));
    expect(costTo(s, id, 1)).toBeUndefined();
    expect(costTo(s, id, 2)).toBe(2);
    const res = applyAction(s, { type: 'move', unitId: id, to: at(2, 0) });
    expect(res.ok && res.state.units[0]).toMatchObject({ hex: at(2, 0), movesLeft: 0 });
  });

  it('not two in a row, unless the movement is enough (horseman)', () => {
    const s = makeTestState(['ppppp']);
    const spear = addUnit(s, 'spearman', at(0, 0));
    addUnit(s, 'spearman', at(1, 0));
    addUnit(s, 'spearman', at(2, 0));
    expect(reachableTiles(s, spear)).toEqual([]);

    const t = makeTestState(['ppppp']);
    const horse = addUnit(t, 'horseman', at(0, 0));
    addUnit(t, 'spearman', at(1, 0));
    addUnit(t, 'spearman', at(2, 0));
    expect(costTo(t, horse, 3)).toBe(3);
    expect(costTo(t, horse, 4)).toBeUndefined();
  });

  it('not through an own unit in a forest (the 1-tile rule pays for no crossing)', () => {
    const s = makeTestState(['pfpp']);
    const id = addUnit(s, 'spearman', at(0, 0));
    addUnit(s, 'spearman', at(1, 0));
    expect(reachableTiles(s, id)).toEqual([]);
  });

  it('a settler passes on a road only', () => {
    const s = makeTestState(['pppp']);
    const id = addUnit(s, 'settler', at(0, 0));
    addUnit(s, 'spearman', at(1, 0));
    expect(reachableTiles(s, id)).toEqual([]);
    for (const col of [1, 2]) addRoad(s, at(col, 0));
    expect(costTo(s, id, 2)).toBe(1);
  });

  it.each([
    ['an enemy unit', (s: State) => addUnit(s, 'spearman', at(1, 0), { owner: 1 })],
    ['an enemy watchtower', (s: State) => addBuilding(s, 'borderTower', at(1, 0), 1)],
    [
      'an own and an enemy unit',
      (s: State) => {
        addUnit(s, 'spearman', at(1, 0));
        addUnit(s, 'spearman', at(2, 0), { owner: 1 });
      },
    ],
  ])('never through %s', (_name, place) => {
    const s = makeTestState(['ppppp']);
    const id = addUnit(s, 'horseman', at(0, 0));
    place(s);
    expect(reachableTiles(s, id)).toEqual([]);
  });

  it('ships sail through own ships', () => {
    const s = makeTestState(['cccc']);
    const id = addUnit(s, 'trireme', at(0, 0));
    addUnit(s, 'transport', at(1, 0));
    const tiles = reachableTiles(s, id).filter((r) => r.kind === undefined);
    expect(tiles.map((r) => r.hex)).toEqual([at(2, 0), at(3, 0)]);
  });
});
