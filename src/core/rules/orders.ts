// Multi-turn move orders (docs/GAME_DESIGN.md, section 7: move orders).
// A unit with an order walks as far as it can each turn along the cheapest path.

import { militaryConfig, TERRAIN, UNITS, type UnitId } from '../../data';
import { distance, findPath, hexEquals, ring, type Hex } from '../hex';
import { inBounds, terrainAt, tileIndex } from '../map';
import type { Building, GameState, PlayerId, Unit } from '../state';
import { updateCapturing } from './capture';
import type { RuleError } from './errors';
import { inFireRange, knownEnemyShooterBuildings } from './fire';
import { enemyTowerAt, hiddenEnemyIds, isShip, moveUnitTo, stepCost } from './movement';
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
  /** A group that stopped together: how many units lost their order (including this one). */
  units?: number;
  /** `arrived` of a whole army: the last of its units is done. */
  army?: boolean;
}

/** How the first walk of a new group order ended, and which units take part. */
export interface GroupOutcome {
  outcome: OrderOutcome;
  ordered: number[];
  leftOut: number[];
  /** Units whose order ended during the first walk because there was no way on. */
  blocked: number[];
}

/** Reasons that stop a whole group, not only the unit that noticed. */
const STOPS_GROUP: readonly OrderOutcome[] = ['enemySpotted', 'underFire', 'fireAhead'];

/** Extra rules for the path of a unit that marches in a group. */
interface GroupRoute {
  /** Ids of the companions: they are on the move too, so planning walks through them. */
  mates: ReadonlySet<number>;
}

const NO_MATES: ReadonlySet<number> = new Set();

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
 * The spot of a group member around a taken target: the free tile nearest to the target whose
 * route is at most `armyFlankDetour` tiles longer than the unit's shortest way up to the target.
 * That way it closes up behind its companions instead of wandering around the target; the best
 * spot may be the tile it stands on. `standoff` > 1 (ranged units facing something to fight):
 * the search starts that far from the target and only takes a nearer tile if there is no other.
 * Returns the path, or null if there is no way at all.
 */
function groupSpotPath(
  state: GameState,
  unit: Unit,
  to: Hex,
  hidden: ReadonlySet<number>,
  knownOnly: boolean,
  shooters: readonly Building[],
  standoff: number,
): Hex[] | null {
  const steps = (h: Hex, ignored: ReadonlySet<number>) => {
    // The unit's own tile is a fine spot as well: it simply stays there.
    if (hexEquals(h, unit.hex)) return { path: [unit.hex], cost: 0 };
    if (!standable(state, unit, h, ignored)) return null;
    return pathTo(state, unit, h, ignored, knownOnly, shooters);
  };
  // The yardstick: the shortest way to any tile of the ring around the target if the own units
  // standing around it were not there. Obstacles farther away count for both, so long ways
  // around water, mountains or waiting units are not taken for wandering.
  const front = new Set(hidden);
  for (const u of state.units) {
    if (u.owner === unit.owner && distance(u.hex, to) <= militaryConfig.spreadRadius) {
      front.add(u.id);
    }
  }
  const approachTo = (r: number) => {
    let shortest = Infinity;
    for (const h of ring(to, r)) {
      const found = steps(h, front);
      if (found) shortest = Math.min(shortest, found.path.length - 1);
    }
    return shortest;
  };
  const keepOutOfFire = !inFireRange(shooters, to);
  /** The best tile of the first of these rings that has one within the limit. */
  const search = (radii: readonly number[], approach: number): Hex[] | null => {
    const limit = approach + militaryConfig.armyFlankDetour;
    for (const r of radii) {
      let best: { path: Hex[]; cost: number; index: number } | null = null;
      for (const h of ring(to, r)) {
        const here = hexEquals(h, unit.hex);
        // A unit with no way towards the target at all has not arrived just by standing still.
        if (here && approach === Infinity) continue;
        if (
          !here &&
          (distance(unit.hex, h) > limit || (keepOutOfFire && inFireRange(shooters, h)))
        ) {
          continue;
        }
        const found = steps(h, hidden);
        if (!found || found.path.length - 1 > limit) continue;
        const index = tileIndex(state.map, h);
        if (!best || found.cost < best.cost || (found.cost === best.cost && index < best.index)) {
          best = { path: found.path, cost: found.cost, index };
        }
      }
      if (best) return best.path;
    }
    return null;
  };
  // Farther out than a single unit looks: a long column queues up behind its front.
  const radius = militaryConfig.spreadRadius + militaryConfig.armyMaxSpread;
  const all = Array.from({ length: radius }, (_, i) => i + 1);
  const outer = all.slice(standoff - 1);
  const nearer = all.slice(0, standoff - 1).reverse();
  if (standoff > 1) {
    const approach = approachTo(standoff);
    const found = approach < Infinity ? search(outer, approach) : null;
    if (found) return found;
  }
  const approach = approachTo(1);
  return (nearer.length > 0 ? search(nearer, approach) : null) ?? search(outer, approach);
}

/**
 * Is there something to fight on the tile: an enemy unit the player can see, an enemy watchtower
 * or an enemy city center?
 */
function isEnemyTarget(
  state: GameState,
  unit: Unit,
  to: Hex,
  hidden: ReadonlySet<number>,
): boolean {
  return (
    state.units.some(
      (u) =>
        u.owner !== unit.owner && u.aboard === null && !hidden.has(u.id) && hexEquals(u.hex, to),
    ) ||
    state.buildings.some(
      (b) =>
        b.owner !== unit.owner &&
        (b.type === 'borderTower' || b.type === 'cityCenter') &&
        hexEquals(b.hex, to),
    )
  );
}

/**
 * Cheapest path from the unit to `to` over known and assumed tiles, or the reason there is none.
 * If an own unit stands on `to`, the path leads to the nearest free tile next to it instead
 * (the last tile of the path is then the real destination).
 * For a group (`group` set) the same happens around a visible enemy unit or watchtower, the
 * companions do not block, and the spot is chosen by `groupSpotPath`.
 */
function findOrderPath(
  state: GameState,
  unit: Unit,
  to: Hex,
  seenHidden: ReadonlySet<number>,
  knownOnly = false,
  group?: GroupRoute,
): { ok: true; path: Hex[] } | { ok: false; error: RuleError } {
  const noPath = { ok: false as const, error: { code: 'noPath' as const } };
  if (!inBounds(state.map, to)) return noPath;
  if (hexEquals(unit.hex, to)) return group ? { ok: true, path: [unit.hex] } : noPath;
  const hidden = group ? new Set([...seenHidden, ...group.mates]) : seenHidden;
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
    // A single unit: an enemy on the tile blocks; an own unit only makes it spread out.
    if (!group && occupant && occupant.owner !== unit.owner) {
      return { ok: false, error: { code: 'destinationOccupied' } };
    }
    const takenForGroup =
      group !== undefined &&
      (enemyTowerAt(state, unit.owner, to) || leavesCityToOthers(state, unit, to, group.mates));
    if (occupant || takenForGroup) {
      // Ranged units keep their distance from something to fight.
      const spread = group
        ? groupSpotPath(
            state,
            unit,
            to,
            hidden,
            knownOnly,
            shooters,
            isEnemyTarget(state, unit, to, hidden) ? Math.max(1, UNITS[unit.type].range) : 1,
          )
        : spreadPath(state, unit, to, hidden, knownOnly, shooters);
      return spread
        ? { ok: true, path: spread }
        : { ok: false, error: { code: 'destinationOccupied' } };
    }
  }
  const found = pathTo(state, unit, to, hidden, knownOnly, shooters);
  return found ? { ok: true, path: found.path } : noPath;
}

/**
 * An enemy city center as the target of a group: units that cannot capture (scouts, settlers)
 * stay next to it, and ranged units stay back if a melee unit can take it.
 */
function leavesCityToOthers(
  state: GameState,
  unit: Unit,
  to: Hex,
  mates: ReadonlySet<number>,
): boolean {
  const def = UNITS[unit.type];
  if (def.canCapture && def.range <= 1) return false;
  const enemyCity = state.buildings.some(
    (b) => b.type === 'cityCenter' && b.owner !== unit.owner && hexEquals(b.hex, to),
  );
  return (
    enemyCity &&
    state.units.some(
      (u) =>
        mates.has(u.id) &&
        UNITS[u.type].canCapture &&
        // A ranged unit only makes way for a melee one.
        (!def.canCapture || UNITS[u.type].range <= 1),
    )
  );
}

/** Ids of the other own units that march with this unit right now. */
function matesOf(state: GameState, unit: Unit): ReadonlySet<number> {
  const group = unit.order?.group;
  if (group === undefined) return NO_MATES;
  return new Set(
    groupMembers(state, unit.owner, group)
      .filter((u) => u.id !== unit.id)
      .map((u) => u.id),
  );
}

/** The own units that currently have an order of this group, ascending id. */
function groupMembers(state: GameState, player: PlayerId, group: number): Unit[] {
  return state.units
    .filter((u) => u.owner === player && u.order?.group === group)
    .sort((a, b) => a.id - b.id);
}

/** Movement points of the slowest of these units. */
function slowest(units: readonly Unit[]): number {
  return Math.min(...units.map((u) => UNITS[u.type].movement));
}

/** Movement points the unit may spend this turn if it must not outrun a unit with `pace`. */
function walkBudget(unit: Unit, pace: number): number {
  return Math.max(0, unit.movesLeft - Math.max(0, UNITS[unit.type].movement - pace));
}

/** Turns a path into the plan: where the unit stands at the end of each turn. */
function planAlong(
  state: GameState,
  unit: Unit,
  path: Hex[],
  hidden: ReadonlySet<number>,
  pace: number,
  knownOnly = false,
): OrderPlan {
  const explored = state.players[unit.owner]?.explored;
  const guess = path.slice(1).some((h) => !explored?.[tileIndex(state.map, h)]);
  const costs = pathCosts(state, unit, path, hidden, knownOnly);
  const perTurn = Math.min(UNITS[unit.type].movement, pace);
  const stops: OrderStop[] = [];
  let idx = 0;
  let turn = 0;
  while (idx < costs.length) {
    const steps =
      turn === 0
        ? unit.attacked
          ? 0
          : stepsThisTurn(costs, idx, walkBudget(unit, pace), unit.hasMoved)
        : stepsThisTurn(costs, idx, perTurn, false);
    idx += steps;
    if (steps > 0) stops.push({ hex: path[idx], turn });
    if (idx < costs.length) turn++;
  }
  return { path, stops, turns: turn, guess };
}

/** Planning cost of each step along the path. */
function pathCosts(
  state: GameState,
  unit: Unit,
  path: Hex[],
  hidden: ReadonlySet<number>,
  knownOnly = false,
): number[] {
  const costs: number[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    costs.push(planningCost(state, unit, path[i], path[i + 1], hidden, knownOnly) ?? 0);
  }
  return costs;
}

/**
 * Plans the walk to `to` without changing anything. With `knownOnly` unexplored tiles do not
 * count as passable (the route must lead over explored tiles only; AI reachability checks).
 * `pace` limits the movement per turn (previews of a group). A unit whose group order leads to
 * `to` uses the pace of its group by itself.
 */
export function planMoveOrder(
  state: GameState,
  unitId: number,
  to: Hex,
  options: { knownOnly?: boolean; pace?: number } = {},
): { ok: true; plan: OrderPlan } | { ok: false; error: RuleError } {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit) return { ok: false, error: { code: 'notOwnUnit' } };
  // Passengers have no move orders (they land first).
  if (unit.aboard !== null) return { ok: false, error: { code: 'passengerCannotAct' } };
  const hidden = hiddenEnemyIds(state, unit);
  const order = unit.order;
  const inGroup = order?.group !== undefined && hexEquals(order.to, to);
  const mates = inGroup ? matesOf(state, unit) : NO_MATES;
  const found = findOrderPath(
    state,
    unit,
    to,
    hidden,
    options.knownOnly,
    inGroup ? { mates } : undefined,
  );
  if (!found.ok) return found;
  const pace =
    options.pace ??
    (inGroup ? slowest(groupMembers(state, unit.owner, order.group!)) : UNITS[unit.type].movement);
  const walkThrough = new Set([...hidden, ...mates]);
  return {
    ok: true,
    plan: planAlong(state, unit, found.path, walkThrough, pace, options.knownOnly),
  };
}

/**
 * Routes of several land units that march to `to` together. Units without a way are left out;
 * `error` is the reason of the left-out unit nearest to the target. A unit already on the target
 * stays there (a path of one tile).
 */
export function planGroup(
  state: GameState,
  units: readonly Unit[],
  to: Hex,
): { plans: { unit: Unit; plan: OrderPlan }[]; error?: RuleError } {
  const nearest = [...units].sort(
    (a, b) => distance(a.hex, to) - distance(b.hex, to) || a.id - b.id,
  );
  let movers = nearest.filter((u) => !hexEquals(u.hex, to));
  const paths = new Map<number, Hex[]>();
  let error: RuleError | undefined;
  // A unit that cannot go stays where it is and may block others: plan again without it.
  for (let changed = true; changed;) {
    changed = false;
    for (const unit of movers) {
      const mates = new Set(movers.filter((u) => u !== unit).map((u) => u.id));
      const found = findOrderPath(state, unit, to, hiddenEnemyIds(state, unit), false, { mates });
      if (found.ok) paths.set(unit.id, found.path);
      else {
        error ??= found.error;
        movers = movers.filter((u) => u !== unit);
        paths.delete(unit.id);
        changed = true;
        break;
      }
    }
  }
  // Units that already stand on their spot do not march and do not slow the others down.
  const marching = movers.filter((u) => paths.get(u.id)!.length > 1);
  const pace = marching.length > 0 ? slowest(marching) : Infinity;
  const plans: { unit: Unit; plan: OrderPlan }[] = [];
  for (const unit of units) {
    const path = hexEquals(unit.hex, to) ? [unit.hex] : paths.get(unit.id);
    if (!path) continue;
    const hidden = new Set([...hiddenEnemyIds(state, unit), ...movers.map((u) => u.id)]);
    plans.push({ unit, plan: planAlong(state, unit, path, hidden, pace) });
  }
  return { plans, error };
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

/** Why the unit's order has to end before it takes another step, if it does. */
function alarm(state: GameState, unit: Unit): 'underFire' | 'enemySpotted' | null {
  const order = unit.order;
  if (!order) return null;
  // Shot since the last walk: an order given without knowing the fire stops here.
  if (order.shot && !order.intoFire) return 'underFire';
  const isNew = (id: number) => !order.seenEnemies.includes(id);
  return enemiesInSight(state, unit).some(isNew) ? 'enemySpotted' : null;
}

/**
 * Walks this turn's part of the unit's order. Mutates the state.
 * Callers only call it for units with an order (without one it does nothing).
 * `pace`: a unit in a group walks no farther than a unit with this movement could.
 */
export function walkOrder(
  state: GameState,
  unit: Unit,
  pace: number = UNITS[unit.type].movement,
): OrderOutcome {
  const order = unit.order;
  if (!order) return 'underway';
  const stop = alarm(state, unit);
  delete order.shot;
  if (stop) {
    unit.order = null;
    return stop;
  }
  const isNew = (id: number) => !order.seenEnemies.includes(id);
  const mates = matesOf(state, unit);
  const group = order.group === undefined ? undefined : { mates };
  // A group aims at the tapped tile: each unit takes the nearest spot around it that is free.
  const target = () => order.around ?? order.to;
  const route = (hidden: ReadonlySet<number>, g = group) =>
    findOrderPath(state, unit, target(), hidden, false, g);
  // Each step re-plans from the current tile with what the owner knows by then: a tile revealed
  // on the way (mountain, water, the target itself) can close the route. No other way = stop.
  const first = route(hiddenEnemyIds(state, unit));
  if (!first.ok) {
    unit.order = null;
    return 'blocked';
  }
  const mateOn = (h: Hex) => state.units.some((u) => mates.has(u.id) && hexEquals(u.hex, h));
  while (!unit.attacked && !hexEquals(unit.hex, order.to)) {
    const hidden = hiddenEnemyIds(state, unit);
    let found = route(hidden);
    if (!found.ok) {
      unit.order = null;
      return 'blocked';
    }
    // A companion in the way: take a short way around it, else wait for it to move on.
    if (group && found.path.length > 1 && mateOn(found.path[1])) {
      const around = route(hidden, { mates: NO_MATES });
      const limit = found.path.length + militaryConfig.armyDetour;
      if (!around.ok || around.path.length < 2 || mateOn(around.path[1])) return 'underway';
      if (around.path.length > limit) return 'underway';
      found = around;
    }
    // An own unit took the destination: the order goes to the free tile next to it.
    order.to = found.path[found.path.length - 1];
    if (hexEquals(unit.hex, order.to)) break;
    const next = found.path[1];
    const walkThrough = new Set([...hidden, ...mates]);
    // Without knowledge of the fire a unit standing outside the zone never ends its turn inside
    // it. A unit already inside walks on (the zone cost makes the route leave it quickly).
    if (!order.intoFire && endsInFire(state, unit, found.path, walkThrough, pace, mateOn)) {
      unit.order = null;
      return 'fireAhead';
    }
    // Null for an unexplored tile: a unit never steps into the fog (vision normally prevents this).
    const cost = stepCost(state, unit, unit.hex, next, hidden);
    if (cost === null) {
      unit.order = null;
      return 'blocked';
    }
    if (cost > walkBudget(unit, pace) && unit.hasMoved) break;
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
  pace: number,
  mateOn: (h: Hex) => boolean,
): boolean {
  const shooters = knownEnemyShooterBuildings(state, unit.owner);
  if (shooters.length === 0 || inFireRange(shooters, unit.hex)) return false;
  const costs = pathCosts(state, unit, path, hidden);
  let steps = stepsThisTurn(costs, 0, walkBudget(unit, pace), unit.hasMoved);
  // The walk ends in front of a companion that is still there.
  const blockedAt = path.findIndex((h, i) => i > 0 && i <= steps && mateOn(h));
  if (blockedAt > 0) steps = blockedAt - 1;
  return steps > 0 && inFireRange(shooters, path[steps]);
}

/** Ends the orders of all own units of the group. Returns how many there were. Mutates. */
export function endGroupOrders(state: GameState, player: PlayerId, group: number): number {
  const members = groupMembers(state, player, group);
  for (const u of members) u.order = null;
  return members.length;
}

/**
 * After the march: members that already stand on the best spot they can get have arrived, the
 * others aim at the spot that is free now. Mutates. Returns the units that arrived.
 */
function settle(state: GameState, player: PlayerId, group: number): Unit[] {
  const done: Unit[] = [];
  // Again after every arrival: that unit is in the way of the others from now on.
  for (let changed = true; changed;) {
    changed = false;
    for (const unit of groupMembers(state, player, group)) {
      const order = unit.order!;
      const found = findOrderPath(
        state,
        unit,
        order.around ?? order.to,
        hiddenEnemyIds(state, unit),
        false,
        { mates: matesOf(state, unit) },
      );
      // No way at all: the next walk reports it.
      if (!found.ok) continue;
      if (found.path.length > 1) order.to = found.path[found.path.length - 1];
      else {
        unit.order = null;
        done.push(unit);
        changed = true;
      }
    }
  }
  return done;
}

interface GroupWalk {
  reports: OrderReport[];
  /** Set if the whole group stopped together. */
  stopped?: OrderOutcome;
  arrived: Unit[];
  blocked: Unit[];
}

/**
 * Walks this turn's part of a group order: nearest to its destination first, so the front makes
 * room for the rest. Mutates. `turnStart`: every unit has its full movement again.
 * Arrivals are reported once for the whole army, when its last unit is done.
 */
function walkGroup(
  state: GameState,
  player: PlayerId,
  group: number,
  turnStart = false,
): GroupWalk {
  const members = groupMembers(state, player, group).sort(
    (a, b) => distance(a.hex, a.order!.to) - distance(b.hex, b.order!.to) || a.id - b.id,
  );
  const walk: GroupWalk = { reports: [], arrived: [], blocked: [] };
  if (members.length === 0) return walk;
  const pace = slowest(members);
  const stopAll = (unit: Unit, outcome: Exclude<OrderOutcome, 'underway'>, own: number) => {
    const units = own + endGroupOrders(state, player, group);
    walk.reports.push({ unitId: unit.id, unitType: unit.type, outcome, units });
    walk.stopped = outcome;
    return walk;
  };
  // Shot or a new enemy in sight before the march: nobody walks.
  for (const unit of members) {
    const stop = alarm(state, unit);
    if (stop) return stopAll(unit, stop, 0);
  }
  let moved = false;
  // Again as long as somebody gets on: a unit that waited may follow once the way is free.
  for (let progress = true; progress;) {
    progress = false;
    for (const unit of members) {
      if (unit.order?.group !== group) continue;
      const from = unit.hex;
      const outcome = walkOrder(state, unit, pace);
      if (!hexEquals(from, unit.hex)) progress = moved = true;
      if (STOPS_GROUP.includes(outcome)) {
        return stopAll(unit, outcome as Exclude<OrderOutcome, 'underway'>, 1);
      }
      if (outcome === 'underway') continue;
      progress = true;
      if (outcome === 'arrived') walk.arrived.push(unit);
      else {
        walk.blocked.push(unit);
        walk.reports.push({ unitId: unit.id, unitType: unit.type, outcome });
      }
    }
  }
  walk.arrived.push(...settle(state, player, group));
  // A whole turn without a single step: the units are in each other's way for good.
  if (turnStart && !moved && walk.arrived.length === 0 && walk.blocked.length === 0) {
    walk.arrived.push(...groupMembers(state, player, group));
    endGroupOrders(state, player, group);
  }
  const last = walk.arrived[walk.arrived.length - 1];
  if (last && groupMembers(state, player, group).length === 0) {
    walk.reports.push({ unitId: last.id, unitType: last.type, outcome: 'arrived', army: true });
  }
  return walk;
}

/**
 * Walks the orders of all units of the player (ascending unit id; a group walks as a whole when
 * its lowest id comes up). Mutates the state.
 */
export function runMoveOrders(state: GameState, player: PlayerId): OrderReport[] {
  const reports: OrderReport[] = [];
  const walked = new Set<number>();
  const units = state.units
    .filter((u) => u.owner === player && u.order)
    .sort((a, b) => a.id - b.id);
  for (const unit of units) {
    // A group that stopped together has no orders left.
    if (!unit.order) continue;
    const group = unit.order.group;
    if (group !== undefined) {
      if (walked.has(group)) continue;
      walked.add(group);
      reports.push(...walkGroup(state, player, group, true).reports);
      continue;
    }
    const outcome = walkOrder(state, unit);
    if (outcome !== 'underway') reports.push({ unitId: unit.id, unitType: unit.type, outcome });
  }
  return reports;
}

/** Ids of the enemy units the player can see right now, ascending. */
function visibleEnemyIds(state: GameState, player: PlayerId): number[] {
  const visible = visibleTiles(state, player);
  return state.units
    .filter((u) => u.owner !== player && u.aboard === null && visible[tileIndex(state.map, u.hex)])
    .map((u) => u.id)
    .sort((a, b) => a - b);
}

/**
 * Was the order given in full knowledge of the fire: a destination or a stop of a planned route
 * lies inside the known fire zone (the player sees the red area and the route)?
 */
function knowsFire(state: GameState, player: PlayerId, plans: readonly OrderPlan[]): boolean {
  const shooters = knownEnemyShooterBuildings(state, player);
  return plans.some(
    (plan) =>
      inFireRange(shooters, plan.path[plan.path.length - 1]) ||
      plan.stops.some((stop) => inFireRange(shooters, stop.hex)),
  );
}

/** Writes the order into the unit (walking is separate). Mutates. */
function giveOrder(
  state: GameState,
  unit: Unit,
  plan: OrderPlan,
  intoFire: boolean,
  group?: { group: number; around: Hex },
): void {
  delete unit.guard;
  unit.order = {
    // The real destination (a free tile next to the target if a unit stands on it).
    to: plan.path[plan.path.length - 1],
    ...(intoFire ? { intoFire: true } : {}),
    seenEnemies: visibleEnemyIds(state, unit.owner),
    ...group,
  };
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
  // Never refused because of fire: the player sees where the route leads.
  giveOrder(state, unit, planned.plan, knowsFire(state, player, [planned.plan]));
  return { outcome: walkOrder(state, unit) };
}

/**
 * Gives several land units one order: they march together. Walks this turn's part right away.
 * Mutates the state. Units without a way are left out and keep what they had.
 */
export function setGroupMoveOrder(
  state: GameState,
  player: PlayerId,
  unitIds: readonly number[],
  to: Hex,
): { error: RuleError } | { group: GroupOutcome } {
  if (unitIds.length === 0 || new Set(unitIds).size !== unitIds.length) {
    return { error: { code: 'notOwnUnit' } };
  }
  const units: Unit[] = [];
  for (const id of unitIds) {
    const unit = state.units.find((u) => u.id === id);
    if (!unit || unit.owner !== player) return { error: { code: 'notOwnUnit' } };
    if (unit.aboard !== null) return { error: { code: 'passengerCannotAct' } };
    if (isShip(unit)) return { error: { code: 'landUnitsOnly' } };
    units.push(unit);
  }
  const { plans, error } = planGroup(state, units, to);
  if (plans.length === 0) return { error: error ?? { code: 'noPath' } };
  const movers = plans.filter((p) => p.plan.path.length > 1);
  const intoFire =
    inFireRange(knownEnemyShooterBuildings(state, player), to) ||
    knowsFire(
      state,
      player,
      movers.map((p) => p.plan),
    );
  const group = state.nextId++;
  for (const { unit, plan } of plans) {
    if (plan.path.length > 1) giveOrder(state, unit, plan, intoFire, { group, around: to });
    else {
      unit.order = null;
      delete unit.guard;
    }
  }
  const { stopped, blocked } = walkGroup(state, player, group);
  const ordered = plans.map((p) => p.unit.id);
  const allArrived = blocked.length === 0 && plans.every((p) => !p.unit.order);
  return {
    group: {
      outcome: stopped ?? (allArrived ? 'arrived' : 'underway'),
      ordered,
      leftOut: unitIds.filter((id) => !ordered.includes(id)),
      blocked: blocked.map((u) => u.id).sort((a, b) => a - b),
    },
  };
}
