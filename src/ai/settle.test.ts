import { describe, expect, it } from 'vitest';
import { addCity, at, makeTestState } from '../core/testing';
import { aiConfig } from '../data';
import { buildContext } from './context';
import { allCramped, cityCap, mayExpandFrom } from './settle';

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
