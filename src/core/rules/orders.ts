// Multi-turn move orders (docs/GAME_DESIGN.md, section 7: move orders).
// A unit with an order walks as far as it can each turn along the cheapest path.

import { militaryConfig, TERRAIN, UNITS, type UnitId } from '../../data';
import { distance, findPath, hexEquals, ring, type Hex } from '../hex';
import { inBounds, terrainAt, tileIndex } from '../map';
import type { Building, GameState, PlayerId, Unit } from '../state';
import { updateCapturing } from './capture';
import type { RuleError } from './errors';
import { inFireRange, knownEnemyShooterBuildings } from './fire';
import { hiddenEnemyIds, isShip, moveUnitTo, stepCost } from './movement';
import { updateExplored, visibleTiles } from './vision';

/** Where a unit stands at the end of a turn's walk. */
export interface OrderStop {
  hex: Hex;
  /** 0 = this turn, 1 = after next turn's walk, ... */
  turn: number;
}

export interface OrderPlan {
  /** All tiles from the unit's tile to the destination, both included. */
  path: Hex[];
  /** Where the unit stands at the end of each turn's walk, in order; the last one is the destination. A turn in which it cannot move has no stop. */
  stops: OrderStop[];
  /** Turn of the last stop = turns until arrival (0 = arrives this turn). */
  turns: number;
  /** True if the route crosses unexplored tiles: `turns` is then only an estimate. */
  guess: boolean;
}

export type OrderOutcome =
  | 'underway'
  | 'arrived'
  | 'blocked'
  | 'enemySpotted'
  // The unit was shot (city or watchtower fire) and its order was given without knowing the fire.
  | 'underFire'
  // The walk would end in range of an enemy city or watchtower the order did not know about.
  | 'fireAhead';

export interface OrderReport {
  unitId: number;
  unitType: UnitId;
  outcome: Exclude<OrderOutcome, 'underway'>;
}

/**
 * Number of steps along `costs` (cost of entering each next path tile) that fit into one turn.
 * A unit that has not moved yet this turn may always make one step (1-tile rule).
 */
function stepsThisTurn(
  costs: number[],
  from: number,
  movesLeft: number,
  hasMoved: boolean,
): number {
  let moves = movesLeft;
  let moved = hasMoved;
  let steps = 0;
  for (let i = from; i < costs.length; i++) {
    const cost = costs[i];
    if (cost <= moves) moves -= cost;
    else if (!moved) moves = Math.max(0, moves - cost);
    else break;
    moved = true;
    steps++;
  }
  return steps;
}

/**
 * Cost of entering `to` for ROUTE PLANNING. Explored tiles use the real step cost. Unexplored
 * tiles are assumed passable at `fogStepCost`: nothing is read from them (neither terrain nor
 * units), so planning leaks no hidden information. Land units assume walkable land and ships
 * assume water. Real steps still use `stepCost` and never enter an unexplored tile.
 */
function planningCost(
  state: GameState,
  unit: Unit,
  from: Hex,
  to: Hex,
  hidden: ReadonlySet<number>,
  knownOnly = false,
): number | null {
  if (!inBounds(state.map, to)) return null;
  if (!state.players[unit.owner]?.explored[tileIndex(state.map, to)]) {
    return knownOnly ? null : militaryConfig.fogStepCost;
  }
  return stepCost(state, unit, from, to, hidden);
}

/** The cheapest path to `to` for route planning: fire zone tiles cost extra so routes go around. */
function pathTo(
  state: GameState,
  unit: Unit,
  to: Hex,
  hidden: ReadonlySet<number>,
  knownOnly: boolean,
  shooters: readonly Building[],
) {
  return findPath(
    unit.hex,
    to,
    (a, b) => {
      const cost = planningCost(state, unit, a, b, hidden, knownOnly);
      if (cost === null) return null;
      return shooters.length > 0 && inFireRange(shooters, b)
        ? cost + militaryConfig.fireZoneStepCost
        : cost;
    },
    { minStepCost: militaryConfig.minStepCost },
  );
}

/** Can the unit stand on this explored tile (right domain, no unit there that it knows of)? */
function standable(state: GameState, unit: Unit, h: Hex, hidden: ReadonlySet<number>): boolean {
  if (!inBounds(state.map, h)) return false;
  if (!state.players[unit.owner]?.explored[tileIndex(state.map, h)]) return false;
  const terrain = terrainAt(state.map, h);
  if (!terrain) return false;
  if (isShip(unit) ? !TERRAIN[terrain].isWater : TERRAIN[terrain].moveCost === null) return false;
  // Never an enemy city center: standing on it would start a capture nobody ordered.
  if (
    state.buildings.some(
      (b) => b.type === 'cityCenter' && b.owner !== unit.owner && hexEquals(b.hex, h),
    )
  ) {
    return false;
  }
  return !state.units.some(
    (u) => u.id !== unit.id && u.aboard === null && hexEquals(u.hex, h) && !hidden.has(u.id),
  );
}

/**
 * The destination is taken by an own unit: the nearest free tile around it that the unit can
 * reach (smallest distance to the destination, then cheapest path, then lowest tile index).
 * Returns the path to that tile, or null if there is none.
 */
function spreadPath(
  state: GameState,
  unit: Unit,
  to: Hex,
  hidden: ReadonlySet<number>,
  knownOnly: boolean,
  shooters: readonly Building[],
): Hex[] | null {
  // A destination outside the fire zone is not spread into it.
  const keepOutOfFire = !inFireRange(shooters, to);
  for (let r = 1; r <= militaryConfig.spreadRadius; r++) {
    let best: { path: Hex[]; cost: number; index: number } | null = null;
    for (const h of ring(to, r)) {
      // The unit's own tile is a fine spot as well: it simply stays there.
      const here = hexEquals(h, unit.hex);
      if (!here && !standable(state, unit, h, hidden)) continue;
      if (keepOutOfFire && !here && inFireRange(shooters, h)) continue;
      const found = here
        ? { path: [unit.hex], cost: 0 }
        : pathTo(state, unit, h, hidden, knownOnly, shooters);
      if (!found) continue;
      const index = tileIndex(state.map, h);
      if (!best || found.cost < best.cost || (found.cost === best.cost && index < best.index)) {
        best = { path: found.path, cost: found.cost, index };
      }
    }
    if (best) return best.path;
  }
  return null;
}

/**
 * Cheapest path from the unit to `to` over known and assumed tiles, or the reason there is none.
 * If an own unit stands on `to`, the path leads to the nearest free tile next to it instead
 * (the last tile of the path is then the real destination).
 */
function findOrderPath(
  state: GameState,
  unit: Unit,
  to: Hex,
  hidden: ReadonlySet<number>,
  knownOnly = false,
): { ok: true; path: Hex[] } | { ok: false; error: RuleError } {
  const noPath = { ok: false as const, error: { code: 'noPath' as const } };
  if (hexEquals(unit.hex, to) || !inBounds(state.map, to)) return noPath;
  // Only an explored destination can be checked; an unexplored one is assumed fine.
  const targetKnown = state.players[unit.owner]?.explored[tileIndex(state.map, to)];
  if (knownOnly && !targetKnown) return noPath;
  const shooters = knownEnemyShooterBuildings(state, unit.owner);
  if (targetKnown) {
    const terrain = terrainAt(state.map, to);
    // Ships sail to water tiles, land units walk to walkable land tiles.
    if (!terrain) return noPath;
    if (isShip(unit) ? !TERRAIN[terrain].isWater : TERRAIN[terrain].moveCost === null) {
      return noPath;
    }
    const occupant = state.units.find(
      (u) => u.id !== unit.id && u.aboard === null && hexEquals(u.hex, to) && !hidden.has(u.id),
    );
    if (occupant) {
      // An enemy on the tile blocks; an own unit only makes the group spread out.
      if (occupant.owner !== unit.owner) {
        return { ok: false, error: { code: 'destinationOccupied' } };
      }
      const spread = spreadPath(state, unit, to, hidden, knownOnly, shooters);
      return spread
        ? { ok: true, path: spread }
        : { ok: false, error: { code: 'destinationOccupied' } };
    }
  }
  const found = pathTo(state, unit, to, hidden, knownOnly, shooters);
  return found ? { ok: true, path: found.path } : noPath;
}

/**
 * Plans the walk to `to` without changing anything. With `knownOnly` unexplored tiles do not
 * count as passable (the route must lead over explored tiles only; AI reachability checks).
 */
export function planMoveOrder(
  state: GameState,
  unitId: number,
  to: Hex,
  options: { knownOnly?: boolean } = {},
): { ok: true; plan: OrderPlan } | { ok: false; error: RuleError } {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit) return { ok: false, error: { code: 'notOwnUnit' } };
  // Passengers have no move orders (they land first).
  if (unit.aboard !== null) return { ok: false, error: { code: 'passengerCannotAct' } };
  const hidden = hiddenEnemyIds(state, unit);
  const found = findOrderPath(state, unit, to, hidden, options.knownOnly);
  if (!found.ok) return found;
  const path = found.path;
  const explored = state.players[unit.owner]?.explored;
  const guess = path.slice(1).some((h) => !explored?.[tileIndex(state.map, h)]);
  const costs: number[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    costs.push(planningCost(state, unit, path[i], path[i + 1], hidden, options.knownOnly) ?? 0);
  }
  const stops: OrderStop[] = [];
  let idx = 0;
  let turn = 0;
  while (idx < costs.length) {
    const steps =
      turn === 0
        ? unit.attacked
          ? 0
          : stepsThisTurn(costs, idx, unit.movesLeft, unit.hasMoved)
        : stepsThisTurn(costs, idx, UNITS[unit.type].movement, false);
    idx += steps;
    if (steps > 0) stops.push({ hex: path[idx], turn });
    if (idx < costs.length) turn++;
  }
  return { ok: true, plan: { path, stops, turns: turn, guess } };
}

/** Ids of enemy units within the unit's vision, ascending. */
export function enemiesInSight(state: GameState, unit: Unit): number[] {
  return state.units
    .filter(
      (u) =>
        u.owner !== unit.owner &&
        u.aboard === null &&
        distance(u.hex, unit.hex) <= militaryConfig.visionUnit,
    )
    .map((u) => u.id)
    .sort((a, b) => a - b);
}

/**
 * Walks this turn's part of the unit's order. Mutates the state.
 * Callers only call it for units with an order (without one it does nothing).
 */
export function walkOrder(state: GameState, unit: Unit): OrderOutcome {
  const order = unit.order;
  if (!order) return 'underway';
  // Shot since the last walk: an order given without knowing the fire stops here.
  const wasShot = order.shot === true;
  delete order.shot;
  if (wasShot && !order.intoFire) {
    unit.order = null;
    return 'underFire';
  }
  const isNew = (id: number) => !order.seenEnemies.includes(id);
  if (enemiesInSight(state, unit).some(isNew)) {
    unit.order = null;
    return 'enemySpotted';
  }
  // Each step re-plans from the current tile with what the owner knows by then: a tile revealed
  // on the way (mountain, water, the target itself) can close the route. No other way = stop.
  if (!findOrderPath(state, unit, order.to, hiddenEnemyIds(state, unit)).ok) {
    unit.order = null;
    return 'blocked';
  }
  while (!unit.attacked && !hexEquals(unit.hex, order.to)) {
    const hidden = hiddenEnemyIds(state, unit);
    const found = findOrderPath(state, unit, order.to, hidden);
    if (!found.ok) {
      unit.order = null;
      return 'blocked';
    }
    // An own unit took the destination: the order goes to the free tile next to it.
    order.to = found.path[found.path.length - 1];
    if (hexEquals(unit.hex, order.to)) break;
    const next = found.path[1];
    // Without knowledge of the fire a unit standing outside the zone never ends its turn inside
    // it. A unit already inside walks on (the zone cost makes the route leave it quickly).
    if (!order.intoFire && endsInFire(state, unit, found.path, hidden)) {
      unit.order = null;
      return 'fireAhead';
    }
    // Null for an unexplored tile: a unit never steps into the fog (vision normally prevents this).
    const cost = stepCost(state, unit, unit.hex, next, hidden);
    if (cost === null) {
      unit.order = null;
      return 'blocked';
    }
    if (cost > unit.movesLeft && unit.hasMoved) break;
    // Any unit, also an unseen one, stops the walk in front of it.
    if (state.units.some((u) => u.id !== unit.id && u.aboard === null && hexEquals(u.hex, next))) {
      unit.order = null;
      return 'blocked';
    }
    moveUnitTo(state, unit, next);
    unit.movesLeft = Math.max(0, unit.movesLeft - cost);
    unit.hasMoved = true;
    unit.acted = true;
    updateCapturing(state, unit);
    updateExplored(state, unit.owner);
    if (enemiesInSight(state, unit).some(isNew)) {
      unit.order = null;
      return 'enemySpotted';
    }
  }
  if (hexEquals(unit.hex, order.to)) {
    unit.order = null;
    return 'arrived';
  }
  return 'underway';
}

/**
 * Would the rest of this turn's walk along `path` end on a tile a known enemy shooter reaches?
 * A unit that already stands inside a zone never counts (it is not stopped for `fireAhead`).
 */
function endsInFire(
  state: GameState,
  unit: Unit,
  path: Hex[],
  hidden: ReadonlySet<number>,
): boolean {
  const shooters = knownEnemyShooterBuildings(state, unit.owner);
  if (shooters.length === 0 || inFireRange(shooters, unit.hex)) return false;
  const costs: number[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    costs.push(planningCost(state, unit, path[i], path[i + 1], hidden) ?? 0);
  }
  const steps = stepsThisTurn(costs, 0, unit.movesLeft, unit.hasMoved);
  return steps > 0 && inFireRange(shooters, path[steps]);
}

/** Walks the orders of all units of the player (ascending unit id). Mutates the state. */
export function runMoveOrders(state: GameState, player: PlayerId): OrderReport[] {
  const reports: OrderReport[] = [];
  const units = state.units
    .filter((u) => u.owner === player && u.order)
    .sort((a, b) => a.id - b.id);
  for (const unit of units) {
    const outcome = walkOrder(state, unit);
    if (outcome !== 'underway') reports.push({ unitId: unit.id, unitType: unit.type, outcome });
  }
  return reports;
}

/**
 * Gives the unit an order and walks this turn's part right away. Mutates the state.
 * Returns the error, or the outcome of that first walk (so the UI can say why it stopped).
 */
export function setMoveOrder(
  state: GameState,
  player: PlayerId,
  unitId: number,
  to: Hex,
): { error: RuleError } | { outcome: OrderOutcome } {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || unit.owner !== player) return { error: { code: 'notOwnUnit' } };
  if (unit.aboard !== null) return { error: { code: 'passengerCannotAct' } };
  const planned = planMoveOrder(state, unitId, to);
  if (!planned.ok) return { error: planned.error };
  const visible = visibleTiles(state, player);
  // The real destination (a free tile next to `to` if an own unit stands on it).
  const destination = planned.plan.path[planned.plan.path.length - 1];
  // Sent in full knowledge of the fire: the destination or a stop of the planned route lies
  // inside the known fire zone (the player sees the red area and the route). Never refused.
  const shooters = knownEnemyShooterBuildings(state, player);
  const intoFire =
    inFireRange(shooters, destination) ||
    planned.plan.stops.some((stop) => inFireRange(shooters, stop.hex));
  unit.order = {
    to: destination,
    ...(intoFire ? { intoFire: true } : {}),
    seenEnemies: state.units
      .filter(
        (u) => u.owner !== player && u.aboard === null && visible[tileIndex(state.map, u.hex)],
      )
      .map((u) => u.id)
      .sort((a, b) => a - b),
  };
  return { outcome: walkOrder(state, unit) };
}
