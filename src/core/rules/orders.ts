// Multi-turn move orders (docs/GAME_DESIGN.md, section 7: move orders).
// A unit with an order walks as far as it can each turn along the cheapest path.

import { militaryConfig, TERRAIN, UNITS, type UnitId } from '../../data';
import { distance, findPath, hexEquals, type Hex } from '../hex';
import { inBounds, terrainAt, tileIndex } from '../map';
import type { GameState, PlayerId, Unit } from '../state';
import { updateCapturing } from './capture';
import type { RuleError } from './errors';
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

export type OrderOutcome = 'underway' | 'arrived' | 'blocked' | 'enemySpotted';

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

/** Cheapest path from the unit to `to` over known and assumed tiles, or the reason there is none. */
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
  if (targetKnown) {
    const terrain = terrainAt(state.map, to);
    // Ships sail to water tiles, land units walk to walkable land tiles.
    if (!terrain) return noPath;
    if (isShip(unit) ? !TERRAIN[terrain].isWater : TERRAIN[terrain].moveCost === null) {
      return noPath;
    }
    if (
      state.units.some(
        (u) => u.id !== unit.id && u.aboard === null && hexEquals(u.hex, to) && !hidden.has(u.id),
      )
    ) {
      return { ok: false, error: { code: 'destinationOccupied' } };
    }
  }
  const found = findPath(
    unit.hex,
    to,
    (a, b) => planningCost(state, unit, a, b, hidden, knownOnly),
    {
      minStepCost: militaryConfig.minStepCost,
    },
  );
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
    const next = found.path[1];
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

/** Gives the unit an order and walks this turn's part right away. Mutates the state. */
export function setMoveOrder(
  state: GameState,
  player: PlayerId,
  unitId: number,
  to: Hex,
): RuleError | null {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || unit.owner !== player) return { code: 'notOwnUnit' };
  if (unit.aboard !== null) return { code: 'passengerCannotAct' };
  const planned = planMoveOrder(state, unitId, to);
  if (!planned.ok) return planned.error;
  const visible = visibleTiles(state, player);
  unit.order = {
    to,
    seenEnemies: state.units
      .filter(
        (u) => u.owner !== player && u.aboard === null && visible[tileIndex(state.map, u.hex)],
      )
      .map((u) => u.id)
      .sort((a, b) => a - b),
  };
  walkOrder(state, unit);
  return null;
}
