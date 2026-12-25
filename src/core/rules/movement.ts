// Unit movement: which tiles a unit can reach this turn (docs/GAME_DESIGN.md, section 7).
// Land units walk on land, ships sail on water. A land unit boards an adjacent own transport
// ship and a passenger lands on an adjacent free land tile; both end its move (M6 rules).
// Units walk through own units if their movement lasts until a free tile (a "leap"); two units
// never stop on the same tile.

import { militaryConfig, TERRAIN, UNITS } from '../../data';
import { hexEquals, neighbors, reachable, type Hex } from '../hex';
import { inBounds, terrainAt, tileIndex } from '../map';
import type { GameState, Unit } from '../state';
import { visibleTiles } from './vision';

/** The unit standing on the tile (passengers are not counted: they ride on a ship). */
export function unitAt(state: GameState, h: Hex): Unit | undefined {
  return state.units.find((u) => u.aboard === null && hexEquals(u.hex, h));
}

/** The units aboard the ship, ascending id. */
export function passengersOf(state: GameState, shipId: number): Unit[] {
  return state.units.filter((u) => u.aboard === shipId).sort((a, b) => a.id - b.id);
}

/** Is the unit a ship (sails on water)? */
export function isShip(unit: Unit): boolean {
  return UNITS[unit.type].domain === 'sea';
}

/** Is the tile a water tile (coast or ocean) inside the map? */
export function isWaterTile(state: GameState, h: Hex): boolean {
  if (!inBounds(state.map, h)) return false;
  const terrain = terrainAt(state.map, h);
  return terrain !== undefined && TERRAIN[terrain].isWater;
}

/** Can a ship sail onto the tile (water tile, no other unit on it)? */
export function isFreeWater(state: GameState, h: Hex, ignoreUnitId = -1): boolean {
  if (!isWaterTile(state, h)) return false;
  return !state.units.some(
    (u) => u.id !== ignoreUnitId && u.aboard === null && hexEquals(u.hex, h),
  );
}

/** Can a land unit stand on the tile (walkable terrain, nobody else there)? */
export function isFreeLand(state: GameState, h: Hex, ignoreUnitId = -1): boolean {
  if (!inBounds(state.map, h)) return false;
  const terrain = terrainAt(state.map, h);
  if (!terrain || TERRAIN[terrain].moveCost === null) return false;
  return !state.units.some(
    (u) => u.id !== ignoreUnitId && u.aboard === null && hexEquals(u.hex, h),
  );
}

/** Moves the unit to the tile; the passengers of a ship travel along. Mutates. */
export function moveUnitTo(state: GameState, unit: Unit, to: Hex): void {
  unit.hex = to;
  for (const p of state.units) if (p.aboard === unit.id) p.hex = to;
}

/**
 * Removes dead units (0 HP or less) and the passengers of ships that are gone. Mutates.
 * Returns how many units were removed.
 */
export function pruneUnits(state: GameState): number {
  const before = state.units.length;
  let units = state.units.filter((u) => u.hp > 0);
  const ids = new Set(units.map((u) => u.id));
  units = units.filter((u) => u.aboard === null || ids.has(u.aboard));
  state.units = units;
  return before - units.length;
}

/** Options for movement queries. */
export interface ReachOptions {
  /** Display only: enemy units on tiles the owner cannot currently see do not block. */
  ignoreHiddenUnits?: boolean;
}

/** One tile a unit can move to. `kind` is set for the two steps that end the move. */
export interface ReachTile {
  hex: Hex;
  cost: number;
  /** 'board' = onto an own transport ship, 'land' = off a ship onto land (both end the move). */
  kind?: 'board' | 'land';
}

/** Ids of enemy units the owner cannot currently see (they must not leak through the highlights). */
export function hiddenEnemyIds(state: GameState, unit: Unit): Set<number> {
  const visible = visibleTiles(state, unit.owner);
  const ids = new Set<number>();
  for (const u of state.units) {
    if (u.owner === unit.owner) continue;
    if (!visible[tileIndex(state.map, u.hex)]) ids.add(u.id);
  }
  return ids;
}

/**
 * Movement points needed to enter `to`, or null if the unit cannot enter it by walking/sailing.
 * Only tiles explored by the unit's owner can be entered (the fog reveals nothing).
 * Land units: terrain cost, halved on a road (never below the minimum step cost); buildings do
 * not block, except enemy watchtowers. Ships: `seaStepCost` per water tile. Passengers never move by themselves, and
 * boarding / landing is not a normal step (see `reachableTiles`).
 * `blocked`: the result of `blockedTiles` for searches that ask about many tiles.
 */
export function stepCost(
  state: GameState,
  unit: Unit,
  _from: Hex,
  to: Hex,
  ignoredUnitIds?: ReadonlySet<number>,
  blocked?: ReadonlySet<number>,
): number | null {
  if (unit.aboard !== null) return null;
  if (!inBounds(state.map, to)) return null;
  const i = tileIndex(state.map, to);
  if (!state.players[unit.owner]?.explored[i]) return null;
  const terrain = terrainAt(state.map, to);
  if (!terrain) return null;
  const sea = isShip(unit);
  if (sea && !TERRAIN[terrain].isWater) return null;
  const base = sea ? militaryConfig.seaStepCost : TERRAIN[terrain].moveCost;
  if (base === null) return null;
  // Enemy watchtowers block the way (they must be attacked); own ones and other buildings do not.
  const taken = blocked
    ? blocked.has(i)
    : (!sea && enemyTowerAt(state, unit.owner, to)) ||
      state.units.some(
        (u) =>
          u.id !== unit.id &&
          u.aboard === null &&
          hexEquals(u.hex, to) &&
          !ignoredUnitIds?.has(u.id),
      );
  if (taken) return null;
  if (sea) return base;
  const cost = state.roads[i] ? base * militaryConfig.roadFactor : base;
  return Math.max(militaryConfig.minStepCost, cost);
}

/** Own units of the unit's domain (land or sea) on the map, except itself: it may cross them. */
function crossable(state: GameState, unit: Unit): Unit[] {
  const sea = isShip(unit);
  return state.units.filter(
    (u) => u.id !== unit.id && u.owner === unit.owner && u.aboard === null && isShip(u) === sea,
  );
}

/** Ids of the own units the unit may walk through, added to `ignored` (for `stepCost`). */
export function withOwnUnits(
  state: GameState,
  unit: Unit,
  ignored?: ReadonlySet<number>,
): Set<number> {
  const ids = new Set(ignored);
  for (const u of crossable(state, unit)) ids.add(u.id);
  return ids;
}

/** Indices of the tiles held by own units (not those in `ignored`): crossed, never stopped on. */
export function ownHeldTiles(
  state: GameState,
  unit: Unit,
  ignored?: ReadonlySet<number>,
): Set<number> {
  const held = new Set<number>();
  for (const u of crossable(state, unit)) {
    if (!ignored?.has(u.id)) held.add(tileIndex(state.map, u.hex));
  }
  return held;
}

/** A way over one or more own-held tiles in a row onto the free tile behind them. */
export interface Leap {
  /** The tiles entered, in order; the last one is the free landing tile. */
  path: Hex[];
  cost: number;
}

/**
 * The leaps from `from`: for every free landing tile the cheapest way that leads there over
 * own-held tiles only (cheapest, then fewest tiles, then lowest tile index), within the unit's
 * full movement. `held`: see `ownHeldTiles`. `cost(a, b)`: cost of entering `b` with the own
 * units out of the way, null if it cannot be entered (also every unexplored tile).
 */
export function leapsFrom(
  state: GameState,
  unit: Unit,
  from: Hex,
  held: ReadonlySet<number>,
  cost: (from: Hex, to: Hex) => number | null,
): Leap[] {
  const isHeld = (h: Hex) => inBounds(state.map, h) && held.has(tileIndex(state.map, h));
  const result: Leap[] = [];
  if (!neighbors(from).some(isHeld)) return result;
  const limit = UNITS[unit.type].movement;
  const done = new Set<number>([tileIndex(state.map, from)]);
  // The open list stays tiny (own units and the tiles around them): a linear search is enough.
  const open: (Leap & { index: number })[] = [];
  const expand = (at: Hex, way: Leap) => {
    for (const n of neighbors(at)) {
      if (!inBounds(state.map, n)) continue;
      // The first tile of a leap is an own-held one (a free neighbour is a normal step).
      if (way.path.length === 0 && !isHeld(n)) continue;
      const index = tileIndex(state.map, n);
      if (done.has(index)) continue;
      const step = cost(at, n);
      if (step === null || way.cost + step > limit) continue;
      open.push({ path: [...way.path, n], cost: way.cost + step, index });
    }
  };
  expand(from, { path: [], cost: 0 });
  while (open.length > 0) {
    let best = 0;
    for (let i = 1; i < open.length; i++) {
      const a = open[i];
      const b = open[best];
      const order = a.cost - b.cost || a.path.length - b.path.length || a.index - b.index;
      if (order < 0) best = i;
    }
    const [next] = open.splice(best, 1);
    if (done.has(next.index)) continue;
    done.add(next.index);
    if (held.has(next.index)) expand(next.path[next.path.length - 1], next);
    else result.push({ path: next.path, cost: next.cost });
  }
  return result;
}

/** Indices of the tiles `stepCost` refuses because a unit or an enemy watchtower is on them. */
export function blockedTiles(
  state: GameState,
  unit: Unit,
  ignoredUnitIds?: ReadonlySet<number>,
): Set<number> {
  const blocked = new Set<number>();
  for (const u of state.units) {
    if (u.id !== unit.id && u.aboard === null && !ignoredUnitIds?.has(u.id)) {
      blocked.add(tileIndex(state.map, u.hex));
    }
  }
  if (!isShip(unit)) {
    for (const b of state.buildings) {
      if (b.type === 'borderTower' && b.owner !== unit.owner) {
        blocked.add(tileIndex(state.map, b.hex));
      }
    }
  }
  return blocked;
}

/** Does an enemy watchtower of `owner` stand on the tile? Enemy watchtowers block movement. */
export function enemyTowerAt(state: GameState, owner: Unit['owner'], h: Hex): boolean {
  return state.buildings.some(
    (b) => b.type === 'borderTower' && b.owner !== owner && hexEquals(b.hex, h),
  );
}

/** Can the transport ship take one more passenger? */
export function hasFreeCapacity(state: GameState, ship: Unit): boolean {
  return passengersOf(state, ship.id).length < UNITS[ship.type].capacity;
}

/**
 * The one-step moves that end the move: a land unit onto an adjacent own transport ship with
 * room, a passenger onto an adjacent free land tile (explored, walkable, nobody there).
 */
function transitionTiles(
  state: GameState,
  unit: Unit,
  ignored: ReadonlySet<number> | undefined,
): ReachTile[] {
  const out: ReachTile[] = [];
  if (isShip(unit) || (unit.movesLeft <= 0 && unit.hasMoved)) return out;
  const explored = state.players[unit.owner]?.explored;
  for (const n of neighbors(unit.hex)) {
    if (!inBounds(state.map, n)) continue;
    const i = tileIndex(state.map, n);
    if (!explored?.[i]) continue;
    const occupant = state.units.find(
      (u) => u.aboard === null && hexEquals(u.hex, n) && !ignored?.has(u.id),
    );
    if (unit.aboard === null) {
      // Board: own transport ship with free capacity.
      if (
        occupant &&
        occupant.owner === unit.owner &&
        UNITS[occupant.type].capacity > 0 &&
        hasFreeCapacity(state, occupant)
      ) {
        out.push({ hex: n, cost: militaryConfig.minStepCost, kind: 'board' });
      }
    } else if (!occupant) {
      // Land: free walkable land.
      const terrain = terrainAt(state.map, n);
      const base = terrain ? TERRAIN[terrain].moveCost : null;
      if (base !== null && base !== undefined && !enemyTowerAt(state, unit.owner, n)) {
        out.push({ hex: n, cost: Math.max(militaryConfig.minStepCost, base), kind: 'land' });
      }
    }
  }
  return out;
}

/**
 * Tiles the unit can reach this turn, with the movement points the trip costs.
 * The way may lead through own units; their tiles are not offered.
 * A unit that has not moved yet this turn may always enter one (free) neighboring tile.
 * A unit that has attacked this turn reaches nothing.
 * Boarding a ship and landing are single steps (`kind`), not part of a longer walk.
 */
export function reachableTiles(
  state: GameState,
  unitId: number,
  opts: ReachOptions = {},
): ReachTile[] {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || unit.attacked) return [];
  const ignored = opts.ignoreHiddenUnits ? hiddenEnemyIds(state, unit) : undefined;
  // Passengers can only land.
  if (unit.aboard !== null) return transitionTiles(state, unit, ignored);
  const through = withOwnUnits(state, unit, ignored);
  const blocked = blockedTiles(state, unit, through);
  const held = ownHeldTiles(state, unit);
  const result: ReachTile[] = reachable(
    unit.hex,
    (from, to) => stepCost(state, unit, from, to, through, blocked),
    unit.movesLeft,
  ).filter((r) => !held.has(tileIndex(state.map, r.hex)));
  if (!unit.hasMoved) {
    for (const n of neighbors(unit.hex)) {
      if (result.some((r) => hexEquals(r.hex, n))) continue;
      const cost = stepCost(state, unit, unit.hex, n, ignored);
      if (cost !== null) result.push({ hex: n, cost });
    }
  }
  result.push(...transitionTiles(state, unit, ignored));
  return result;
}
