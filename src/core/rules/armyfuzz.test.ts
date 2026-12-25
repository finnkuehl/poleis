// Random armies on random mixed terrain with a known enemy tower and city.
import { describe, expect, it } from 'vitest';
import { applyAction } from '../actions';
import { GOOD_IDS, TERRAIN, UNITS, type Stock, type UnitId } from '../../data';
import { distance, hexEquals, reachable, type Hex } from '../hex';
import type { GameState } from '../state';
import { addBuilding, addCity, addUnit, at, makeTestState } from '../testing';
import { inBounds, terrainAt, tileIndex } from '../map';
import { planGroup } from './orders';
import { visibleTiles } from './vision';

const WIDTH = 16;
const HEIGHT = 12;
/**
 * How many random situations the test plays. For a long run by hand:
 * `ARMY_FUZZ=5000 npx vitest run armyfuzz --testTimeout=900000`.
 */
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env;
const CASES = Number(env?.ARMY_FUZZ ?? 60);

/** Small deterministic random numbers for the test maps. */
const random = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

/** Cheapest cost between two tiles with every unit out of the way (a lower bound). */
function atLeast(s: GameState, from: Hex, to: Hex): number {
  if (hexEquals(from, to)) return 0;
  const cost = (_a: Hex, b: Hex) => {
    const terrain = inBounds(s.map, b) ? terrainAt(s.map, b) : undefined;
    return terrain ? TERRAIN[terrain].moveCost : null;
  };
  return reachable(from, cost, 20).find((r) => hexEquals(r.hex, to))?.cost ?? Infinity;
}

/** No two units on one tile, and nobody walked farther than its movement allows. */
function broken(before: GameState, after: GameState): string[] {
  const problems: string[] = [];
  const tiles = after.units
    .filter((u) => u.aboard === null)
    .map((u) => tileIndex(after.map, u.hex));
  if (new Set(tiles).size !== tiles.length) problems.push('two units on one tile');
  for (const u of after.units) {
    const from = before.units.find((x) => x.id === u.id)?.hex;
    if (!from || hexEquals(from, u.hex) || distance(from, u.hex) === 1) continue;
    const spent = UNITS[u.type].movement - u.movesLeft;
    if (atLeast(after, from, u.hex) > spent) problems.push(`${u.type} ${u.id} outran itself`);
  }
  return problems;
}

function scenario(seed: number) {
  const rnd = random(seed * 977 + 13);
  const rows = Array.from({ length: HEIGHT }, () =>
    Array.from({ length: WIDTH }, () => {
      const x = rnd();
      return x < 0.1 ? 'm' : x < 0.16 ? 'c' : x < 0.3 ? 'f' : x < 0.36 ? 'h' : 'p';
    }).join(''),
  );
  const s = makeTestState(rows);
  const goods = {} as Stock;
  for (const id of GOOD_IDS) goods[id] = 100000;
  s.players[0].goods = goods;
  s.players.push({
    id: 1,
    isHuman: false,
    civ: null,
    name: '',
    color: 1,
    alive: true,
    goods: { ...goods },
    explored: s.map.tiles.map(() => true),
    eventsSeen: 0,
  });
  const free: Hex[] = [];
  rows.forEach((row, r) =>
    [...row].forEach((terrain, c) => {
      if ('pfh'.includes(terrain)) free.push(at(c, r));
    }),
  );
  const take = () => free.splice(Math.floor(rnd() * free.length), 1)[0];
  const city = take();
  addCity(s, city, { owner: 1, radius: 0 });
  const tower = take();
  addBuilding(s, 'borderTower', tower, 1);
  // The target: free land, the tower, the city or an enemy unit.
  const kind = seed % 4;
  const target = kind === 1 ? tower : kind === 2 ? city : take();
  if (kind === 3) addUnit(s, 'hoplite', target, { owner: 1 });
  const types: UnitId[] = ['spearman', 'archer', 'hoplite', 'horseman', 'scout'];
  const ids = Array.from({ length: 2 + (seed % 9) }, (_, i) => addUnit(s, types[i % 5], take()));
  // Own units that stand around and do not march: the army walks through them.
  const extra: UnitId[] = ['spearman', 'settler', 'horseman'];
  for (let i = 0; i < seed % 7; i++) addUnit(s, extra[i % 3], take());
  // Attacks on enemy units (half of those cases): a lookout keeps the target in view, and more
  // enemies stand around it, out of everybody's sight, so the army only notices them on the way.
  if (kind === 3 && seed % 8 === 3) {
    const pick = (fits: (h: Hex) => boolean) => {
      const found = free.filter(fits);
      const h = found[Math.floor(rnd() * found.length)];
      if (h) free.splice(free.indexOf(h), 1);
      return h;
    };
    const lookout = pick((h) => distance(h, target) === 2);
    if (lookout) addUnit(s, 'scout', lookout);
    const unseen = (h: Hex) => s.units.every((u) => u.owner !== 0 || distance(u.hex, h) > 2);
    for (let i = 0; i < 3; i++) {
      const hidden = pick((h) => distance(h, target) <= 3 && unseen(h));
      if (hidden) addUnit(s, 'archer', hidden, { owner: 1 });
    }
  }
  return { s, ids, target };
}

/** Plays one situation; returns what went wrong and which kinds of orders came up. */
function play(seed: number) {
  const { s, ids, target } = scenario(seed);
  const problems: string[] = [];
  const unit = (state: GameState, id: number) => state.units.find((u) => u.id === id);
  const farBefore = new Map(ids.map((id) => [id, distance(unit(s, id)!.hex, target)]));
  const first = applyAction(s, { type: 'setGroupOrder', unitIds: ids, to: target });
  if (!first.ok) return { problems, refused: true, stopped: false };
  let state = first.state;
  problems.push(...broken(s, state));
  // Is there something to fight on the target that the player sees right now?
  const fight =
    visibleTiles(s, 0)[tileIndex(s.map, target)] &&
    (s.units.some((u) => u.owner === 1 && hexEquals(u.hex, target)) ||
      s.buildings.some((b) => b.owner === 1 && hexEquals(b.hex, target)));
  let stopped = first.groupOutcome!.outcome !== 'underway';
  let noticed = first.groupOutcome!.spotted > 0;
  for (let turn = 0; turn < 40 && state.units.some((u) => u.order); turn++) {
    // Nobody dies: only the walking matters here.
    for (const u of state.units) u.hp = UNITS[u.type].hp;
    const before = state;
    const next = applyAction(state, { type: 'endTurn' });
    // Taking the only enemy city ends the game.
    if (!next.ok && next.error.code === 'gameOver') return { problems, refused: false, stopped };
    if (!next.ok) return { problems: [next.error.code], refused: false, stopped };
    state = next.state;
    for (const report of state.lastReport!.orders) {
      if (report.outcome === 'fireAhead' || report.outcome === 'underFire') {
        // Both shooters were known from the start: they never stop the army.
        problems.push(report.outcome);
      }
      if (report.outcome === 'enemySpotted') stopped = true;
      if (report.outcome === 'moreEnemies') noticed = true;
    }
    problems.push(...broken(before, state));
  }
  if (state.units.some((u) => u.order)) problems.push('never ends');
  let dropped = false;
  if (fight && !stopped) {
    for (const id of first.groupOutcome!.ordered) {
      const u = unit(state, id);
      if (!u || first.groupOutcome!.blocked.includes(id)) continue;
      // Nobody is dropped on the way: planning again would not bring the unit any closer.
      const again = planGroup(state, [u], target).plans[0]?.plan.path.at(-1);
      if (again && distance(again, target) < distance(u.hex, target)) dropped = true;
    }
  }
  // Further enemies noticed on the way can close the short way or take the free spots: an army
  // that lines up on may then end one tile farther out than a unit started.
  const slack = noticed ? 1 : 0;
  // With a visible enemy target nobody ends farther away, however the march ended. Not where
  // further enemies stopped the army in the middle of a way around an obstacle.
  if (fight && !(seed % 8 === 3 && stopped)) {
    for (const id of first.groupOutcome!.ordered) {
      const u = unit(state, id);
      if (!u) continue;
      const allowed = Math.max(farBefore.get(id)!, UNITS[u.type].range) + slack;
      if (distance(u.hex, target) > allowed) problems.push(`farther ${u.type} ${id}`);
    }
  }
  // A march that was not interrupted leaves nobody farther from the target than before.
  if (!stopped && first.groupOutcome!.blocked.length === 0) {
    for (const id of first.groupOutcome!.ordered) {
      const u = unit(state, id);
      if (!u || hexEquals(u.hex, target)) continue;
      // An archer standing next to the target may step back to its range.
      const allowed = Math.max(farBefore.get(id)!, UNITS[u.type].range) + slack;
      if (distance(u.hex, target) > allowed) problems.push(`retreat of ${u.type} ${id}`);
    }
  }
  return { problems, refused: false, stopped, dropped, noticed };
}

describe('army fuzz', () => {
  it(
    'known fire never stops an army, every order ends, nobody retreats',
    { timeout: env?.ARMY_FUZZ ? 900000 : 30000 },
    () => {
      const failed: { seed: number; problems: string[] }[] = [];
      let refused = 0;
      let stopped = 0;
      let noticed = 0;
      const dropped: number[] = [];
      for (let seed = 1; seed <= CASES; seed++) {
        const result = play(seed);
        if (result.refused) refused++;
        if (result.stopped) stopped++;
        if (result.noticed) noticed++;
        if (result.dropped) dropped.push(seed);
        if (result.problems.length > 0) failed.push({ seed, problems: result.problems });
      }
      if (env?.ARMY_FUZZ) {
        console.log({
          count: CASES,
          refused,
          stopped,
          noticed,
          failed: failed.length,
          first: failed.slice(0, 15),
          dropped,
        });
      }
      expect(failed).toEqual([]);
      // Some armies line up while they discover more enemies.
      expect(noticed).toBeGreaterThan(0);
      // Known rest: a mate can free a closer tile after a unit has arrived and has no order left.
      expect(dropped.length).toBeLessThanOrEqual(CASES / 1000);
    },
  );
});
