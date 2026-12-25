// Multi-turn move orders (docs/GAME_DESIGN.md, section 7: move orders).
// A unit with an order walks as far as it can each turn along the cheapest path.
// Own units are crossed by "leaps" (see movement.ts): a turn never ends on their tiles.

import { militaryConfig, TERRAIN, UNITS, type UnitId } from '../../data';
import { distance, findPath, floodGrid, hexEquals, neighbors, ring, type Hex } from '../hex';
import { hexAtIndex, inBounds, terrainAt, tileIndex } from '../map';
import type { Building, GameState, PlayerId, Unit } from '../state';
import { updateCapturing } from './capture';
import type { RuleError } from './errors';
import { inFireRange, knownEnemyShooterBuildings } from './fire';
import {
  blockedTiles,
  enemyTowerAt,
  hiddenEnemyIds,
  isShip,
  leapsFrom,
  moveUnitTo,
  ownHeldTiles,
  stepCost,
  withOwnUnits,
  type Leap,
} from './movement';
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
  /** `moreEnemies`: an attacking army noticed further enemies and lines up on (no stop). */
  outcome: Exclude<OrderOutcome, 'underway'> | 'moreEnemies';
  /** `moreEnemies`: how many new enemy units. */
  enemies?: number;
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
  /** New enemy units an attacking army noticed on the first walk without stopping. */
  spotted: number;
}

/** Reasons that stop a whole group, not only the unit that noticed. */
const STOPS_GROUP: readonly OrderOutcome[] = ['enemySpotted', 'underFire', 'fireAhead'];

/** Extra rules for the path of a unit that marches in a group. */
interface GroupRoute {
  /** Ids of the companions: they are on the move too, so planning walks through them. */
  mates: ReadonlySet<number>;
  /** All companions, if `mates` leaves some out (a way around them). Missing = `mates`. */
  army?: ReadonlySet<number>;
  /** False: plan around own units only, never through them. Missing = true. */
  leaps?: boolean;
}

const NO_MATES: ReadonlySet<number> = new Set();

/** What a unit has for the rest of a turn's walk. */
interface TurnMoves {
  /** Movement points left. */
  moves: number;
  /** Points that normal steps must leave unused so as not to outrun the group. */
  slack: number;
  moved: boolean;
}

/** `slack` for a unit that must not walk farther than a unit with `pace`. */
function slackFor(unit: Unit, pace: number): number {
  return Math.max(0, UNITS[unit.type].movement - pace);
}

/**
 * The next move along `path` from index `from`: one step, or a leap over own units (`held`) to
 * the next free tile. `costs[i]` is the cost of entering `path[i + 1]`. Returns the index landed
 * on and the cost, or null if it does not fit into this turn. A unit that has not moved yet may
 * always make one step (1-tile rule), but that never pays for a leap. A leap may use all movement
 * points left, also those the pace of a group holds back.
 */
function nextMove(
  path: readonly Hex[],
  costs: readonly number[],
  from: number,
  turn: TurnMoves,
  held: (h: Hex) => boolean,
): { end: number; cost: number } | null {
  let end = from + 1;
  let cost = costs[from];
  while (end < costs.length && held(path[end])) cost += costs[end++];
  if (held(path[end])) return null;
  const fits =
    end === from + 1
      ? cost <= Math.max(0, turn.moves - turn.slack) || !turn.moved
      : cost <= turn.moves;
  return fits ? { end, cost } : null;
}

/**
 * How far the unit gets along `path` in one turn: the path indices it lands on, move by move (the
 * last one is where the turn ends). `stop(h)`: the walk ends in front of a move that starts on `h`.
 */
function turnMoves(
  path: readonly Hex[],
  costs: readonly number[],
  from: number,
  start: TurnMoves,
  held: (h: Hex) => boolean,
  stop: (h: Hex) => boolean = () => false,
): number[] {
  const turn = { ...start };
  const ends: number[] = [];
  let at = from;
  while (at < costs.length && !stop(path[at + 1])) {
    const move = nextMove(path, costs, at, turn, held);
    if (!move) break;
    turn.moves = Math.max(0, turn.moves - move.cost);
    turn.moved = true;
    at = move.end;
    ends.push(at);
  }
  return ends;
}

/** Is the tile one of these (tile indices)? */
function isOn(state: GameState, tiles: ReadonlySet<number>): (h: Hex) => boolean {
  return (h) => tiles.has(tileIndex(state.map, h));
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
  blocked?: ReadonlySet<number>,
): number | null {
  if (!inBounds(state.map, to)) return null;
  if (!state.players[unit.owner]?.explored[tileIndex(state.map, to)]) {
    return knownOnly ? null : militaryConfig.fogStepCost;
  }
  return stepCost(state, unit, from, to, hidden, blocked);
}

/**
 * Route planning cost of a step: fire zone tiles cost extra so routes go around. The cost of
 * entering a tile does not depend on where one comes from, so it is looked up once per search.
 */
function routeCost(
  state: GameState,
  unit: Unit,
  hidden: ReadonlySet<number>,
  knownOnly: boolean,
  shooters: readonly Building[],
) {
  const known: (number | null | undefined)[] = new Array(state.map.tiles.length);
  const blocked = blockedTiles(state, unit, hidden);
  return (a: Hex, b: Hex): number | null => {
    const index = tileIndex(state.map, b);
    if (index < 0) return null;
    let entry = known[index];
    if (entry !== undefined) return entry;
    const cost = planningCost(state, unit, a, b, hidden, knownOnly, blocked);
    entry =
      cost !== null && shooters.length > 0 && inFireRange(shooters, b)
        ? cost + militaryConfig.fireZoneStepCost
        : cost;
    return (known[index] = entry);
  };
}

/**
 * The leaps over own units for route planning (those not in `hidden`), with the fire zone
 * surcharge per tile and the tie-breaker `leapTieCost` per leap. Undefined if there is nothing to leap over.
 */
function routeLeaps(
  state: GameState,
  unit: Unit,
  hidden: ReadonlySet<number>,
  shooters: readonly Building[],
): ((from: Hex) => Leap[]) | undefined {
  const held = ownHeldTiles(state, unit, hidden);
  if (held.size === 0) return undefined;
  const through = withOwnUnits(state, unit, hidden);
  const blocked = blockedTiles(state, unit, through);
  const real = (a: Hex, b: Hex) => stepCost(state, unit, a, b, through, blocked);
  const surcharge = (path: readonly Hex[]) =>
    shooters.length === 0
      ? 0
      : path.filter((h) => inFireRange(shooters, h)).length * militaryConfig.fireZoneStepCost;
  // Leaps start next to an own unit only: skip all other tiles at once.
  const beside = new Set<number>();
  for (const i of held) {
    for (const h of neighbors(hexAtIndex(state.map, i))) {
      if (inBounds(state.map, h)) beside.add(tileIndex(state.map, h));
    }
  }
  const known = new Map<number, Leap[]>();
  return (from) => {
    const index = tileIndex(state.map, from);
    if (!beside.has(index)) return [];
    let leaps = known.get(index);
    if (!leaps) {
      leaps = leapsFrom(state, unit, from, held, real).map((leap) => ({
        path: leap.path,
        // Planning only: of two equally cheap ways the one over free tiles wins.
        cost: leap.cost + surcharge(leap.path) + militaryConfig.leapTieCost,
      }));
      known.set(index, leaps);
    }
    return leaps;
  };
}

/** The cheapest path to `to` for route planning. */
function pathTo(
  state: GameState,
  unit: Unit,
  to: Hex,
  hidden: ReadonlySet<number>,
  knownOnly: boolean,
  shooters: readonly Building[],
  leaps = true,
) {
  return findPath(unit.hex, to, routeCost(state, unit, hidden, knownOnly, shooters), {
    minStepCost: militaryConfig.minStepCost,
    jumps: leaps ? routeLeaps(state, unit, hidden, shooters) : undefined,
  });
}

/** `floodGrid` with the costs and rules of `pathTo`: the way to every tile at once. */
function floodFor(
  state: GameState,
  unit: Unit,
  hidden: ReadonlySet<number>,
  knownOnly: boolean,
  shooters: readonly Building[],
  leaps: boolean,
) {
  const cost = routeCost(state, unit, hidden, knownOnly, shooters);
  const jumps = leaps ? routeLeaps(state, unit, hidden, shooters) : undefined;
  const { width, height } = state.map;
  return floodGrid(
    width,
    height,
    tileIndex(state.map, unit.hex),
    (index) => cost(unit.hex, hexAtIndex(state.map, index)),
    jumps &&
      ((index) =>
        jumps(hexAtIndex(state.map, index)).map((leap) => ({
          to: tileIndex(state.map, leap.path[leap.path.length - 1]),
          steps: leap.path.length,
          cost: leap.cost,
        }))),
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
  leaps: boolean,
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
        : pathTo(state, unit, h, hidden, knownOnly, shooters, leaps);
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
  leaps: boolean,
): Hex[] | null {
  // The yardstick: the shortest way to any tile of the ring around the target if the own units
  // standing around it were not there. Obstacles farther away count for both, so long ways
  // around water, mountains or waiting units are not taken for wandering.
  const front = new Set(hidden);
  const everyone = new Set(hidden);
  for (const u of state.units) {
    if (u.owner !== unit.owner) continue;
    everyone.add(u.id);
    if (distance(u.hex, to) <= militaryConfig.spreadRadius) front.add(u.id);
  }
  /** The unit's ways to all tiles, not counting the units in `ignored` (computed when needed). */
  const waysPast = (ignored: ReadonlySet<number>) => {
    let ways: ReturnType<typeof floodGrid> | undefined;
    return (h: Hex): { cost: number; steps: number } | null => {
      // The unit's own tile is a fine spot as well: it simply stays there.
      if (hexEquals(h, unit.hex)) return { cost: 0, steps: 0 };
      if (!standable(state, unit, h, ignored)) return null;
      ways ??= floodFor(state, unit, ignored, knownOnly, shooters, leaps);
      const index = tileIndex(state.map, h);
      const cost = ways.cost[index];
      return cost === Infinity ? null : { cost, steps: ways.steps[index] };
    };
  };
  const ahead = waysPast(front);
  const now = waysPast(hidden);
  const approachTo = (r: number, ways: typeof ahead) => {
    let shortest = Infinity;
    for (const h of ring(to, r)) {
      const found = ways(h);
      if (found) shortest = Math.min(shortest, found.steps);
    }
    return shortest;
  };
  const keepOutOfFire = !inFireRange(shooters, to);
  /** The best tile of the first of these rings that has one within the limit. */
  const search = (radii: readonly number[], approach: number): Hex[] | null => {
    const limit = approach + militaryConfig.armyFlankDetour;
    for (const r of radii) {
      let best: { hex: Hex; cost: number; index: number } | null = null;
      for (const h of ring(to, r)) {
        const here = hexEquals(h, unit.hex);
        if (
          !here &&
          (distance(unit.hex, h) > limit || (keepOutOfFire && inFireRange(shooters, h)))
        ) {
          continue;
        }
        const found = now(h);
        if (!found || found.steps > limit) continue;
        const index = tileIndex(state.map, h);
        if (!best || found.cost < best.cost || (found.cost === best.cost && index < best.index)) {
          best = { hex: h, cost: found.cost, index };
        }
      }
      if (best) {
        if (hexEquals(best.hex, unit.hex)) return [unit.hex];
        return pathTo(state, unit, best.hex, hidden, knownOnly, shooters, leaps)?.path ?? null;
      }
    }
    return null;
  };
  // Farther out than a single unit looks: a long column queues up behind its front.
  const radius = militaryConfig.spreadRadius + militaryConfig.armyMaxSpread;
  const all = Array.from({ length: radius }, (_, i) => i + 1);
  const outer = all.slice(standoff - 1);
  const nearer = all.slice(0, standoff - 1).reverse();
  if (standoff > 1) {
    const approach = approachTo(standoff, ahead);
    const found = approach < Infinity ? search(outer, approach) : null;
    if (found) return found;
  }
  const approach = approachTo(1, ahead);
  // Not even with all own units out of the way is there a way up to the target: no spot at all.
  // (If only own units farther back are in the way, the unit still queues up behind them.)
  if (approach === Infinity && approachTo(1, waysPast(everyone)) === Infinity) return null;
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
  const leaps = group?.leaps ?? true;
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
      (enemyTowerAt(state, unit.owner, to) ||
        leavesCityToOthers(state, unit, to, group.army ?? group.mates));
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
            leaps,
          )
        : spreadPath(state, unit, to, hidden, knownOnly, shooters, leaps);
      return spread
        ? { ok: true, path: spread }
        : { ok: false, error: { code: group ? 'noPath' : 'destinationOccupied' } };
    }
  }
  const found = pathTo(state, unit, to, hidden, knownOnly, shooters, leaps);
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
  // A turn never ends on an own unit that stays (those in `hidden` move on).
  let held = isOn(state, ownHeldTiles(state, unit, hidden));
  const slack = slackFor(unit, pace);
  const stops: OrderStop[] = [];
  let idx = 0;
  let turn = 0;
  while (idx < costs.length) {
    const now =
      turn === 0
        ? { moves: unit.movesLeft, slack, moved: unit.hasMoved }
        : { moves: UNITS[unit.type].movement, slack, moved: false };
    const end =
      unit.attacked && turn === 0 ? undefined : turnMoves(path, costs, idx, now, held).at(-1);
    if (end !== undefined) {
      idx = end;
      stops.push({ hex: path[idx], turn });
    } else if (turn > 0) {
      // Cannot happen with a route from `findOrderPath`; never loop forever if it does.
      held = () => false;
      continue;
    }
    if (idx < costs.length) turn++;
  }
  return { path, stops, turns: turn, guess };
}

/** Planning cost of each step along the path (own units on it do not count). */
function pathCosts(
  state: GameState,
  unit: Unit,
  path: Hex[],
  hidden: ReadonlySet<number>,
  knownOnly = false,
): number[] {
  const through = withOwnUnits(state, unit, hidden);
  const costs: number[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    costs.push(planningCost(state, unit, path[i], path[i + 1], through, knownOnly) ?? 0);
  }
  return costs;
}

/**
 * Plans the walk to `to` without changing anything. With `knownOnly` unexplored tiles do not
 * count as passable (the route must lead over explored tiles only; AI reachability checks).
 * `pace` limits the movement per turn (previews of a group). A unit whose group order leads to
 * `to` uses the pace of its group by itself, unless `alone` asks for the route of a new single
 * order.
 */
export function planMoveOrder(
  state: GameState,
  unitId: number,
  to: Hex,
  options: { knownOnly?: boolean; pace?: number; alone?: boolean } = {},
): { ok: true; plan: OrderPlan } | { ok: false; error: RuleError } {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit) return { ok: false, error: { code: 'notOwnUnit' } };
  // Passengers have no move orders (they land first).
  if (unit.aboard !== null) return { ok: false, error: { code: 'passengerCannotAct' } };
  const hidden = hiddenEnemyIds(state, unit);
  const order = unit.order;
  const inGroup = !options.alone && order?.group !== undefined && hexEquals(order.to, to);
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
  // A unit that cannot go stays where it is and may be in the way of others: plan again without it.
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
    const hidden = new Set([...hiddenEnemyIds(state, unit), ...marching.map((u) => u.id)]);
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

/** Is there an enemy unit or watchtower on the tile that the player sees right now? */
function seesEnemyToAttack(state: GameState, player: PlayerId, h: Hex): boolean {
  if (!visibleTiles(state, player)[tileIndex(state.map, h)]) return false;
  return (
    state.units.some((u) => u.owner !== player && u.aboard === null && hexEquals(u.hex, h)) ||
    enemyTowerAt(state, player, h)
  );
}

/**
 * Enemies in the unit's sight that its order has not seen yet. An attacking army takes them in its
 * stride if the enemy it was sent at is still in view, the unit is close to it and somebody who can
 * attack still marches: they then count as seen for every member and are added to `noticed`.
 * Returns false if the order has to stop.
 */
function takeNotice(
  state: GameState,
  unit: Unit,
  fresh: readonly number[],
  noticed: Set<number>,
): boolean {
  const order = unit.order!;
  if (fresh.length === 0) return true;
  if (!order.attack || !order.around || order.group === undefined) return false;
  if (distance(unit.hex, order.around) > militaryConfig.armyAttackRadius) return false;
  if (!seesEnemyToAttack(state, unit.owner, order.around)) return false;
  const members = groupMembers(state, unit.owner, order.group);
  // The soldiers are done and only settlers still march: that is no attack any more.
  if (!members.some((u) => UNITS[u.type].range > 0)) return false;
  for (const member of members) {
    member.order!.seenEnemies.push(
      ...fresh.filter((id) => !member.order!.seenEnemies.includes(id)),
    );
  }
  for (const id of fresh) noticed.add(id);
  return true;
}

/** Ids of the enemies in the unit's sight that are new to its order. */
function newInSight(state: GameState, unit: Unit): number[] {
  return enemiesInSight(state, unit).filter((id) => !unit.order!.seenEnemies.includes(id));
}

/** Why the unit's order has to end before it takes another step, if it does. */
function alarm(
  state: GameState,
  unit: Unit,
  noticed: Set<number>,
): 'underFire' | 'enemySpotted' | null {
  const order = unit.order;
  if (!order) return null;
  // Shot since the last walk: an order given without knowing the fire stops here.
  if (order.shot && !order.intoFire) return 'underFire';
  return takeNotice(state, unit, newInSight(state, unit), noticed) ? null : 'enemySpotted';
}

/**
 * Has a unit of a group nothing left to walk this turn? Past the pace of the group it can still
 * leap over an own unit next to it.
 */
function spent(state: GameState, unit: Unit, pace: number, held: (h: Hex) => boolean): boolean {
  if (!unit.hasMoved || walkBudget(unit, pace) > 0) return false;
  return !(
    unit.movesLeft > 0 && neighbors(unit.hex).some((n) => inBounds(state.map, n) && held(n))
  );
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
  noticed: Set<number> = new Set(),
): OrderOutcome {
  const order = unit.order;
  if (!order) return 'underway';
  const stop = alarm(state, unit, noticed);
  delete order.shot;
  if (stop) {
    unit.order = null;
    return stop;
  }
  const mates = matesOf(state, unit);
  const group = order.group === undefined ? undefined : { mates };
  // A group aims at the tapped tile: each unit takes the nearest spot around it that is free.
  const target = () => order.around ?? order.to;
  const route = (hidden: ReadonlySet<number>, g: GroupRoute | undefined = group) =>
    findOrderPath(state, unit, target(), hidden, false, g);
  // Each step re-plans from the current tile with what the owner knows by then: a tile revealed
  // on the way (mountain, water, the target itself) can close the route. No other way = stop.
  const first = route(hiddenEnemyIds(state, unit));
  if (!first.ok) {
    unit.order = null;
    return 'blocked';
  }
  let ready: typeof first | undefined = first;
  const mateOn = (h: Hex) => state.units.some((u) => mates.has(u.id) && hexEquals(u.hex, h));
  // Tiles of all own units, companions included (none of them moves while this unit walks).
  const held = ownHeldTiles(state, unit);
  const heldOn = isOn(state, held);
  const moves = (): TurnMoves => ({
    moves: unit.movesLeft,
    slack: slackFor(unit, pace),
    moved: unit.hasMoved,
  });

  /**
   * A companion stands on the next tile of the route `ahead`: a short way around it, if possible
   * one that walks, else one that leaps over it right now. Null = wait.
   */
  const wayAround = (ahead: Hex[], hidden: ReadonlySet<number>) => {
    const far = (h: Hex) => distance(h, target());
    const find = (leaps: boolean) => {
      const around = route(hidden, { mates: NO_MATES, army: mates, leaps });
      if (!around.ok || around.path.length < 2) return null;
      if (around.path.length > ahead.length + militaryConfig.armyDetour) return null;
      const path = around.path;
      const move = nextMove(path, pathCosts(state, unit, path, hidden), 0, moves(), heldOn);
      const leaping = heldOn(path[1]);
      if (leaping) {
        // Only if the unit gets there now and nearer to the target.
        if (!move || far(path[move.end]) >= far(unit.hex)) return null;
      } else if (far(path[1]) > Math.max(far(unit.hex), far(ahead[1]))) {
        // Never backwards to get past a companion: the unit might end up stuck back there.
        return null;
      }
      // Not into fire to get past a companion: waiting is better.
      if (!order.intoFire && fireAtEnd(state, unit, path, hidden, pace)) return null;
      return { around, leaping, fits: move !== null };
    };
    const walking = find(false);
    if (walking?.fits) return walking.around;
    const leap = find(true);
    if (leap?.leaping) return leap.around;
    return walking?.around ?? leap?.around ?? null;
  };

  // Tile where the unit breaks off this turn's walk so as not to end it in known fire.
  let halt: Hex | undefined;
  while (!unit.attacked && !hexEquals(unit.hex, order.to)) {
    if (halt && hexEquals(unit.hex, halt)) break;
    // No move left: a group looks for its spots again after the walk (`settle`).
    if (group && spent(state, unit, pace, heldOn)) break;
    const hidden = hiddenEnemyIds(state, unit);
    // Nothing has changed before the first step: the check above already found the way.
    let found = ready ?? route(hidden);
    ready = undefined;
    if (!found.ok) {
      unit.order = null;
      return 'blocked';
    }
    // Where the normal route leads: a tile on a way around a companion is never the destination.
    const goal = found.path[found.path.length - 1];
    // A companion in the way: take a short way around it, else wait for it to move on.
    let waitFor: ((h: Hex) => boolean) | undefined = mateOn;
    if (group && found.path.length > 1 && mateOn(found.path[1])) {
      const around = wayAround(found.path, hidden);
      if (!around) return 'underway';
      found = around;
      waitFor = undefined;
    }
    // An own unit took the destination: the order goes to the free tile next to it.
    order.to = goal;
    if (hexEquals(unit.hex, order.to)) break;
    const path = found.path;
    // Without knowledge of the fire a unit standing outside the zone never ends its turn inside
    // it. A unit already inside walks on (the zone cost makes the route leave it quickly).
    if (!order.intoFire) {
      const fire = fireAtEnd(state, unit, path, hidden, pace, waitFor);
      if (fire) {
        const known = new Set(order.shooters);
        if (
          !group ||
          inFireRange(
            fire.shooters.filter((b) => !known.has(b.id)),
            fire.end,
          )
        ) {
          unit.order = null;
          return 'fireAhead';
        }
        // An army that knows this fire stops short of it, or waits for its full movement. If
        // even that would not get it through, it goes on.
        if (fire.safe > 0) halt ??= path[fire.safe];
        else if (unit.hasMoved) break;
      }
    }
    // The tiles of the next move: one step, or all of a leap over own units.
    let end = 1;
    while (end < path.length - 1 && heldOn(path[end])) end++;
    const tiles = path.slice(1, end + 1);
    const through = withOwnUnits(state, unit, hidden);
    const costs = tiles.map((h) => stepCost(state, unit, unit.hex, h, through));
    // Null for an unexplored tile: a unit never steps into the fog (vision normally prevents this).
    if (costs.some((c) => c === null)) {
      unit.order = null;
      return 'blocked';
    }
    const move = nextMove(path, costs as number[], 0, moves(), heldOn);
    if (!move) break;
    // Any other player's unit, also an unseen one, stops the walk in front of it.
    if (
      state.units.some(
        (u) =>
          u.owner !== unit.owner && u.aboard === null && tiles.some((h) => hexEquals(u.hex, h)),
      )
    ) {
      unit.order = null;
      return 'blocked';
    }
    // A leap is always finished, even if an enemy comes into sight on the way.
    const fresh = new Set<number>();
    for (const h of tiles) {
      moveUnitTo(state, unit, h);
      updateExplored(state, unit.owner);
      for (const id of newInSight(state, unit)) fresh.add(id);
    }
    unit.movesLeft = Math.max(0, unit.movesLeft - move.cost);
    unit.hasMoved = true;
    unit.acted = true;
    updateCapturing(state, unit);
    if (!takeNotice(state, unit, [...fresh], noticed)) {
      unit.order = null;
      return 'enemySpotted';
    }
  }
  if (hexEquals(unit.hex, order.to)) {
    // A group spot was chosen from farther back: from here a better one may be within reach.
    const again = group ? route(hiddenEnemyIds(state, unit)) : undefined;
    if (again?.ok && again.path.length > 1) {
      order.to = again.path[again.path.length - 1];
      return 'underway';
    }
    unit.order = null;
    return 'arrived';
  }
  return 'underway';
}

/**
 * Would the rest of this turn's walk along `path` end on a tile a known enemy shooter reaches?
 * Then: those shooters, the end tile and the path index of the last free tile before the fire that
 * is still safe to stop on (0 = none). A unit that already stands inside a zone never counts (it is
 * not stopped for `fireAhead`). `waitFor`: tiles of companions the walk stops in front of.
 */
function fireAtEnd(
  state: GameState,
  unit: Unit,
  path: Hex[],
  hidden: ReadonlySet<number>,
  pace: number,
  waitFor?: (h: Hex) => boolean,
): { shooters: Building[]; end: Hex; safe: number } | null {
  const shooters = knownEnemyShooterBuildings(state, unit.owner);
  if (shooters.length === 0 || inFireRange(shooters, unit.hex)) return null;
  const ends = turnMoves(
    path,
    pathCosts(state, unit, path, hidden),
    0,
    { moves: unit.movesLeft, slack: slackFor(unit, pace), moved: unit.hasMoved },
    isOn(state, ownHeldTiles(state, unit)),
    waitFor,
  );
  const end = ends.at(-1);
  if (end === undefined || !inFireRange(shooters, path[end])) return null;
  let safe = 0;
  for (const next of ends) {
    if (next >= end || path.slice(safe + 1, next + 1).some((h) => inFireRange(shooters, h))) break;
    safe = next;
  }
  return { shooters, end: path[end], safe };
}

/**
 * Notes where each member stands at the end of its turn. True if all of them have been in exactly
 * these positions twice before, a cycle apart: they only get in each other's way. A march that
 * turns back (round a bay, out of a dead end) passes each tile twice at most.
 */
export function goesInCircles(state: GameState, members: readonly Unit[]): boolean {
  const longest = militaryConfig.armyLoopTurns;
  for (const unit of members) {
    const order = unit.order!;
    const trail = [...(order.trail ?? []), tileIndex(state.map, unit.hex)];
    order.trail = trail.slice(-(2 * longest + 1));
  }
  for (let cycle = 1; cycle <= longest; cycle++) {
    const repeats = members.every(({ order }) => {
      const trail = order!.trail!;
      const last = trail.length - 1;
      return trail[last] === trail[last - cycle] && trail[last] === trail[last - 2 * cycle];
    });
    if (repeats) return true;
  }
  return false;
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
  /** The ways found so far. */
  const ways = new Map<number, Hex[]>();
  const queue = groupMembers(state, player, group);
  for (let i = 0; i < queue.length; i++) {
    const unit = queue[i];
    const order = unit.order;
    if (!order) continue;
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
    if (found.path.length > 1) {
      order.to = found.path[found.path.length - 1];
      ways.set(unit.id, found.path);
      continue;
    }
    unit.order = null;
    done.push(unit);
    // That unit stays where it is from now on: look again for the ways that led over its tile.
    for (const [id, path] of ways) {
      if (!path.some((h) => hexEquals(h, unit.hex))) continue;
      ways.delete(id);
      queue.push(state.units.find((u) => u.id === id)!);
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
  /** New enemy units noticed without stopping (0 if the army stopped). */
  spotted: number;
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
  const walk: GroupWalk = { reports: [], arrived: [], blocked: [], spotted: 0 };
  if (members.length === 0) return walk;
  const pace = slowest(members);
  const arrivedEarlier = members.some((u) => u.order!.matesArrived);
  const stopAll = (unit: Unit, outcome: Exclude<OrderOutcome, 'underway'>, own: number) => {
    const units = own + endGroupOrders(state, player, group);
    walk.reports.push({ unitId: unit.id, unitType: unit.type, outcome, units });
    walk.stopped = outcome;
    return walk;
  };
  const noticed = new Set<number>();
  /** The first member that noticed a further enemy (the report names it). */
  let noticer: Unit | undefined;
  const note = (unit: Unit) => {
    if (noticed.size > 0) noticer ??= unit;
  };
  // Shot or a new enemy in sight before the march: nobody walks. First all members that may take
  // new enemies in their stride, so that what they see does not stop one that is farther back.
  for (const unit of members) {
    takeNotice(state, unit, newInSight(state, unit), noticed);
    note(unit);
  }
  for (const unit of members) {
    const stop = alarm(state, unit, noticed);
    if (stop) return stopAll(unit, stop, 0);
  }
  let moved = false;
  // Again as long as somebody gets on: a unit that waited may follow once the way is free.
  for (let progress = true, first = true; progress; first = false) {
    progress = false;
    for (const unit of members) {
      if (unit.order?.group !== group) continue;
      if (!first && spent(state, unit, pace, isOn(state, ownHeldTiles(state, unit)))) continue;
      const from = unit.hex;
      const outcome = walkOrder(state, unit, pace, noticed);
      note(unit);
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
  // The loop guard compares turns in a row: after an arrival or a block it starts afresh.
  if (walk.arrived.length > 0 || walk.blocked.length > 0) {
    for (const u of groupMembers(state, player, group)) delete u.order!.trail;
  }
  // A whole turn without a single step, or pacing back and forth: the units are in each other's
  // way for good.
  if (turnStart && walk.arrived.length === 0 && walk.blocked.length === 0) {
    const open = groupMembers(state, player, group);
    if (!moved || (open.length > 0 && goesInCircles(state, open))) {
      walk.arrived.push(...open);
      endGroupOrders(state, player, group);
    }
  }
  if (noticer) {
    walk.spotted = noticed.size;
    walk.reports.push({
      unitId: noticer.id,
      unitType: noticer.type,
      outcome: 'moreEnemies',
      enemies: noticed.size,
    });
  }
  const left = groupMembers(state, player, group);
  if (walk.arrived.length > 0) for (const u of left) u.order!.matesArrived = true;
  // The army has arrived, even if its last unit found the way blocked.
  const last = walk.arrived.at(-1) ?? (arrivedEarlier ? walk.blocked.at(-1) : undefined);
  if (last && left.length === 0) {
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
  group?: { group: number; around: Hex; matesArrived?: true; attack?: true },
): void {
  delete unit.guard;
  unit.order = {
    // The real destination (a free tile next to the target if a unit stands on it).
    to: plan.path[plan.path.length - 1],
    ...(intoFire ? { intoFire: true } : {}),
    seenEnemies: visibleEnemyIds(state, unit.owner),
    ...(group
      ? { ...group, shooters: knownEnemyShooterBuildings(state, unit.owner).map((b) => b.id) }
      : {}),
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
  // As a single unit, also if it marched in a group up to now.
  const planned = planMoveOrder(state, unitId, to, { alone: true });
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
  // Units that stand on their spot already are done at once.
  const done = movers.length < plans.length ? ({ matesArrived: true } as const) : {};
  // Sent at an enemy in view that somebody of the army can attack?
  const attack =
    seesEnemyToAttack(state, player, to) && movers.some((p) => UNITS[p.unit.type].range > 0)
      ? ({ attack: true } as const)
      : {};
  for (const { unit, plan } of plans) {
    if (plan.path.length > 1)
      giveOrder(state, unit, plan, intoFire, { group, around: to, ...done, ...attack });
    else {
      unit.order = null;
      delete unit.guard;
    }
  }
  const { stopped, blocked, spotted } = walkGroup(state, player, group);
  const ordered = plans.map((p) => p.unit.id);
  const allArrived = blocked.length === 0 && plans.every((p) => !p.unit.order);
  return {
    group: {
      outcome: stopped ?? (allArrived ? 'arrived' : 'underway'),
      ordered,
      leftOut: unitIds.filter((id) => !ordered.includes(id)),
      blocked: blocked.map((u) => u.id).sort((a, b) => a - b),
      spotted,
    },
  };
}
