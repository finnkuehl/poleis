// City levels: needs and the requirements to advance (see docs/GAME_DESIGN.md, section 6).

import type { CityLevel } from './buildings';
import type { GoodId, Goods } from './goods';

/** All levels from lowest to highest. */
export const CITY_LEVELS: readonly CityLevel[] = ['settlement', 'polis', 'metropolis'];

/** A need besides food: 1 of `good` per `residentsPer` residents each turn (rounded up). */
export interface Need {
  good: GoodId;
  residentsPer: number;
}

/** Requirements to advance to the next level. */
export interface Advance {
  to: CityLevel;
  // Residents the city needs.
  minResidents: number;
  // The player's buildings must produce at least this good per turn to cover what all cities
  // need of it (the other cities at their level + this city at the next level's rate).
  supplyGood: GoodId;
  // Goods paid once when advancing.
  cost: Goods;
}

export interface CityLevelDef {
  /** Most watchtowers (border towers) one city of this level may have. */
  maxTowers: number;
  /**
   * How far the city's land reaches from the city center, in tiles. Advancing a city claims
   * the tiles of the new radius that nobody owns yet (the Settlement radius is what founding
   * a city claims and must equal `BUILDINGS.cityCenter.territoryRadius`).
   */
  territoryRadius: number;
  /** Needs of this level besides food. */
  needs: readonly Need[];
  /** How to reach the next level (null = highest level). */
  next: Advance | null;
}

export const CITY_LEVEL_DEFS: Record<CityLevel, CityLevelDef> = {
  settlement: {
    // Watchtower limit per city: 3 as a Settlement, 6 as a Polis, 9 as a Metropolis.
    maxTowers: 3,
    // Land radius: 2 as a Settlement, 3 as a Polis, 4 as a Metropolis.
    territoryRadius: 2,
    needs: [],
    next: {
      to: 'polis',
      minResidents: 20,
      supplyGood: 'oil',
      cost: { planks: 20, stone: 20, drachmas: 30 },
    },
  },
  polis: {
    maxTowers: 6,
    territoryRadius: 3,
    needs: [{ good: 'oil', residentsPer: 10 }],
    next: {
      to: 'metropolis',
      minResidents: 50,
      supplyGood: 'wine',
      cost: { planks: 40, stone: 40, bronze: 10, drachmas: 80 },
    },
  },
  metropolis: {
    maxTowers: 9,
    territoryRadius: 4,
    needs: [
      { good: 'oil', residentsPer: 10 },
      { good: 'wine', residentsPer: 10 },
    ],
    next: null,
  },
};
