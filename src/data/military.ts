import type { CityLevel } from './buildings';

// General military numbers (see docs/GAME_DESIGN.md, section 7).
// To rebalance: change the numbers below, save, reload the game.

export const militaryConfig = {
  // Food every unit eats per turn (after the residents; fish first, then grain).
  upkeepFood: 1,
  // Drachmas ("pay") every unit costs per turn. If food or drachmas do not last for all units,
  // every unit loses `starvationDamage` HP (once, even if both are short).
  upkeepDrachmas: 1,
  // HP every unit loses per turn if the food or the pay does not last for all units.
  starvationDamage: 2,
  // HP healed per turn by a unit that neither moved nor attacked.
  healIdle: 2,
  // Same, but standing inside the own territory.
  healOwnTerritory: 4,
  // Cost multiplier for entering a tile with a road (0.5 = half price).
  roadFactor: 0.5,
  // Movement points a ship spends per water tile (roads do not matter at sea).
  seaStepCost: 1,
  // Movement points a move order assumes for entering an UNEXPLORED tile when it plans a route
  // (1 = like plains). Only a guess: the real cost is paid once the tile is explored.
  fogStepCost: 1,
  // No single step costs less than this, even with a road.
  minStepCost: 0.5,
  // Route planning only, units never pay it: walking through own units counts this much extra per
  // crossing, so that of two equally long ways the one over free tiles is taken. Keep it far below
  // any real step cost. (1/1024, because computers add such fractions without rounding errors.)
  leapTieCost: 1 / 1024,
  // Combat damage = share of attack power x attack x this factor.
  damageFactor: 4.5,
  // Defense multiplier for a unit standing on a city center.
  wallBonus: 1.5,
  // A city needs at least this many residents to train a settler.
  settlerMinCityResidents: 3,
  // A new city must be at least this many tiles from every city center.
  foundMinDistance: 4,
  // Residents of a city founded by a settler.
  newCityResidents: 2,
  // Test mode (&sandbox): distance between the human city and the passive enemy city.
  // The spot closest to `preferred` within min..max is used.
  sandboxEnemyDistance: { min: 6, max: 9, preferred: 7 },
  // Route planning: extra cost for every path tile inside the fire zone of an enemy city center
  // or watchtower (a tile such a building can shoot at). Move orders then walk around the zone
  // if the detour costs less than this per tile. Higher = units avoid enemy fire more strictly.
  // Only buildings the player has already explored count (the fog hides the rest).
  fireZoneStepCost: 6,
  // Group spreading: if the destination of a move order is taken by an own unit, the unit goes
  // to the nearest free tile within this many tiles of the destination.
  spreadRadius: 3,
  // The "Army" button picks the tapped unit plus your soldiers within this many tiles of it.
  armyPickRadius: 2,
  // The button picks soldiers in a chain (each within `armyPickRadius` of another picked one),
  // but never farther than this many tiles from the tapped unit.
  // It also limits how far from a target an army looks for spots to queue up (with `spreadRadius`).
  armyMaxSpread: 5,
  // Units marching together: if a companion is in the way, a unit walks around it when that
  // makes the route at most this many tiles longer. Otherwise it waits for the companion.
  armyDetour: 2,
  // Spots around a target (an enemy, or a tile companions already hold): a unit only takes one
  // that is at most this many tiles farther than its shortest way up to the target. 1 = front
  // and flanks, but it never walks around to the far side; it closes up behind the others.
  armyFlankDetour: 1,
  // An army sent at an enemy the player can see keeps lining up when more enemies come into
  // sight, if the unit that notices them is at most this many tiles from the tapped enemy.
  // Farther away (or on a normal march) the whole army stops.
  armyAttackRadius: 3,
  // Units marching together can get in each other's way for good, pacing back and forth. The
  // march ends when all of them repeat the same positions for the third time; this is the longest
  // such cycle (in turns) that is noticed.
  armyLoopTurns: 4,
  // Vision range of units, in tiles.
  visionUnit: 2,
  // Vision range of city centers and border towers, in tiles.
  visionCity: 3,

  // City and watchtower fire (docs/GAME_DESIGN.md, section 7): at the start of its owner's turn
  // every city center and every watchtower shoots once at an enemy unit in range. The damage is
  // fixed and the target never shoots back. A city and its own watchtowers do not shoot the unit
  // that is capturing that city (towers of another city still do). Damage never cancels a
  // capture: only killing the capturing unit (or it leaving the city center) stops it.
  defense: {
    // No city or watchtower fires before this turn (peace time). Matches
    // `aiConfig.peaceUntilTurn`: nobody is attacked before then. The passive test-mode enemy
    // fires from turn 1 so the feature can be tried in the sandbox.
    defenseFromTurn: 15,
    // Range in tiles (hex distance).
    range: 2,
    // Damage of a city center's shot, by city level.
    cityDamage: { settlement: 3, polis: 4, metropolis: 5 } as Record<CityLevel, number>,
    // Damage of a watchtower's shot.
    towerDamage: 2,
    // Units can attack enemy watchtowers (no counterattack: the tower already shoots each turn).
    // Health of a watchtower.
    towerHp: 10,
    // Defense value of a watchtower in the combat formula (a hoplite has 2 as well).
    towerDefense: 2,
    // Health a damaged watchtower regains at the start of its owner's turn.
    towerRepair: 2,
  },
};
