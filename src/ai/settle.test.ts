import { describe, expect, it } from 'vitest';
import { distance, neighbors } from '../core/hex';
import { addBuilding, addCity, addUnit, at, makeTestState } from '../core/testing';
import { aiConfig, militaryConfig } from '../data';
import { buildContext } from './context';
import { allCramped, cityCap, mayExpandFrom, settlerCandidates } from './settle';

const M = aiConfig.military;

/**
 * An AI (player 0, a builder) with `cities` cities on a bare mountain range: every city is
 * cramped (no free plains or hills). `turn` decides whether the extra cities are allowed yet.
 */
function crampedAi(cities: number, turn: number) {
  const s = makeTestState([
    'mmmmmmmmmmmmmmmmmmmmmmmmmmmmmm',
    'mmmmmmmmmmmmmmmmmmmmmmmmmmmmmm',
    'mmmmmmmmmmmmmmmmmmmmmmmmmmmmmm',
  ]);
  s.turn = turn;
  for (let i = 0; i < cities; i++) addCity(s, at(1 + i * 4, 1), { residents: 10, radius: 1 });
  return buildContext(s, 0);
}

describe('cramped AI settles beyond its city cap', () => {
  const cap = M.maxCities.builder;

  it('is cramped when no city has room', () => {
    expect(allCramped(crampedAi(2, 60))).toBe(true);
  });

  it('may send a settler at the personality cap, but only up to cap + extra', () => {
    expect(mayExpandFrom(crampedAi(cap - 1, 60), crampedAi(cap - 1, 60).cities[0].city)).toBe(true);
    const atCap = crampedAi(cap, 60);
    expect(cityCap(atCap)).toBe(cap + M.extraCitiesWhenCramped);
    expect(mayExpandFrom(atCap, atCap.cities[0].city)).toBe(true);
    const full = crampedAi(cap + M.extraCitiesWhenCramped, 60);
    expect(mayExpandFrom(full, full.cities[0].city)).toBe(false);
  });

  it('keeps the plain cap early in the game', () => {
    const early = crampedAi(cap, M.extraCitiesFromTurn - 1);
    expect(cityCap(early)).toBe(cap);
    expect(mayExpandFrom(early, early.cities[0].city)).toBe(false);
  });
});

/** An open plains map with an own city on the left; `enemyTower` adds an enemy watchtower. */
function openWorld(enemyTower?: { col: number; row: number }) {
  const s = makeTestState(
    Array.from({ length: 9 }, () => 'p'.repeat(24)),
    {
      goods: { grain: 20, planks: 20 },
    },
  );
  s.turn = 60;
  addCity(s, at(2, 4), { residents: 10 });
  if (enemyTower) {
    const me = s.players[0];
    s.players.push({ ...me, id: 1, isHuman: false, civ: 'sparta', goods: { ...me.goods } });
    addBuilding(s, 'borderTower', at(enemyTower.col, enemyTower.row), 1);
  }
  return s;
}

describe('settlers while a city could soon advance', () => {
  /** A Settlement with 20 residents on open land, with or without its oil production. */
  function growing(withOil: boolean) {
    const s = openWorld();
    s.cities[0].residents = 20;
    if (withOil) {
      addBuilding(s, 'oliveGrove', at(2, 3));
      addBuilding(s, 'oilPress', at(3, 4));
    }
    const ctx = buildContext(s, 0);
    ctx.foodProd = 99; // plenty of food: only the saving rule decides
    return mayExpandFrom(ctx, ctx.cities[0].city);
  }

  it('may go out while the oil production is still missing', () => {
    expect(growing(false)).toBe(true);
  });

  it('stay home once only goods are missing for the advance', () => {
    expect(growing(true)).toBe(false);
  });
});

const walkKeys = (ctx: ReturnType<typeof buildContext>, unitId: number): string[] =>
  settlerCandidates(ctx)
    .filter((c) => c.action?.type === 'setOrder' && c.action.unitId === unitId)
    .map((c) => c.key);

describe('settlers', () => {
  it('a second settler skips the site the first one is walking to (stopover order)', () => {
    const s = openWorld();
    const a = addUnit(s, 'settler', at(8, 4));
    const b = addUnit(s, 'settler', at(8, 5));
    // The site settler B would walk to first.
    const key = walkKeys(buildContext(s, 0), b)[0];
    const [q, r] = key.split(':settle:')[1].split(',').map(Number);
    const site = { q, r };
    const unitA = s.units.find((u) => u.id === a)!;
    // The first settler walks to the site in legs: its order only holds the next stopover.
    const stopover = neighbors(unitA.hex).sort((x, y) => distance(x, site) - distance(y, site))[0];
    unitA.order = { to: stopover, seenEnemies: [] };
    expect(walkKeys(buildContext(s, 0), b)).not.toContain(key);
  });

  it('a settler inside enemy fire range walks out of it first', () => {
    const s = openWorld({ col: 9, row: 4 });
    const id = addUnit(s, 'settler', at(8, 4));
    const out = settlerCandidates(buildContext(s, 0)).filter(
      (c) => c.action?.type === 'setOrder' && c.action.unitId === id,
    );
    expect(out.length).toBe(1);
    const to = (out[0].action as { to: { q: number; r: number } }).to;
    expect(distance(to, at(9, 4))).toBeGreaterThan(militaryConfig.defense.range);
  });
});
