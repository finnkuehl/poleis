// Random armies on random mixed terrain with a known enemy tower and city.
import { describe, expect, it } from 'vitest';
import { applyAction } from '../actions';
import { GOOD_IDS, UNITS, type Stock, type UnitId } from '../../data';
import { distance, hexEquals, type Hex } from '../hex';
import type { GameState } from '../state';
import { addBuilding, addCity, addUnit, at, makeTestState } from '../testing';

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
  return { s, ids, target };
}

/** Plays one situation; returns what went wrong and which kinds of orders came up. */
function play(seed: number) {
  const { s, ids, target } = scenario(seed);
  const problems: string[] = [];
  const unit = (state: GameState, id: number) => state.units.find((u) => u.id === id);
  const before = new Map(ids.map((id) => [id, distance(unit(s, id)!.hex, target)]));
  const first = applyAction(s, { type: 'setGroupOrder', unitIds: ids, to: target });
  if (!first.ok) return { problems, refused: true, stopped: false };
  let state = first.state;
  let stopped = first.groupOutcome!.outcome !== 'underway';
  for (let turn = 0; turn < 40 && state.units.some((u) => u.order); turn++) {
    // Nobody dies: only the walking matters here.
    for (const u of state.units) u.hp = UNITS[u.type].hp;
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
    }
    const tiles = state.units.filter((u) => u.aboard === null).map((u) => `${u.hex.q},${u.hex.r}`);
    if (new Set(tiles).size !== tiles.length) problems.push('two units on one tile');
  }
  if (state.units.some((u) => u.order)) problems.push('never ends');
  // A march that was not interrupted leaves nobody farther from the target than before.
  if (!stopped && first.groupOutcome!.blocked.length === 0) {
    for (const id of first.groupOutcome!.ordered) {
      const u = unit(state, id);
      if (!u || hexEquals(u.hex, target)) continue;
      // An archer standing next to the target may step back to its range.
      const allowed = Math.max(before.get(id)!, UNITS[u.type].range);
      if (distance(u.hex, target) > allowed) problems.push(`retreat of ${u.type} ${id}`);
    }
  }
  return { problems, refused: false, stopped };
}

describe('army fuzz', () => {
  it(
    'known fire never stops an army, every order ends, nobody retreats',
    { timeout: env?.ARMY_FUZZ ? 900000 : 30000 },
    () => {
      const failed: { seed: number; problems: string[] }[] = [];
      let refused = 0;
      let stopped = 0;
      for (let seed = 1; seed <= CASES; seed++) {
        const result = play(seed);
        if (result.refused) refused++;
        if (result.stopped) stopped++;
        if (result.problems.length > 0) failed.push({ seed, problems: result.problems });
      }
      if (env?.ARMY_FUZZ) {
        console.log({
          count: CASES,
          refused,
          stopped,
          failed: failed.length,
          first: failed.slice(0, 15),
        });
      }
      expect(failed).toEqual([]);
    },
  );
});
