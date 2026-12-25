// Unit commands of the AI: exploring, defending, attacking, capturing, retreating.
// Every unit gets at most one movement command per turn (group `cmd:<id>`) and one attack
// (group `atk:<id>`); both are only offered while the unit can still do them.

import { distance, findPath, hexEquals, neighbors, type Hex } from '../core/hex';
import { hexAtIndex, terrainAt, tileIndex } from '../core/map';
import {
  attackTargets,
  canStrike,
  captureThreats,
  towerCombatPreview,
  towerTargets,
  shotDamage,
  combatPreview,
  planMoveOrder,
  reachableTiles,
  stepCost,
  withOwnUnits,
  type CombatPreview,
  type OrderPlan,
} from '../core/rules';
import type { City, GameState, Unit } from '../core/state';
import { aiConfig, militaryConfig, TERRAIN, UNITS } from '../data';
import type { AiContext } from './context';
import { defendersWanted } from './training';
import type { Candidate } from './types';
import {
  freeKnown,
  hpShare,
  isCombat,
  isEnemyCenter,
  knownEnemyShooters,
  landSearch,
  nearestDistance,
  ownCenters,
  ownTerritory,
  strength,
  viewOf,
  type View,
} from './view';

const M = aiConfig.military;

interface Roles {
  /** Defender unit id -> the city it guards. */
  defenders: Map<number, City>;
  /** Own units on the center of a threatened own city: they stay there. */
  centerHolders: Set<number>;
  /** Combat units that are not defenders. */
  army: Unit[];
  scouts: Unit[];
}

const roleCache = new WeakMap<View, Roles>();

/** Splits the units into roles; stateless: the nearest units to a city defend it. */
function rolesOf(view: View): Roles {
  const cached = roleCache.get(view);
  if (cached) return cached;
  const combat = view.units.filter(isCombat);
  const taken = new Set<number>();
  const defenders = new Map<number, City>();
  // A unit on the center of a threatened city always counts as that city's defender.
  const centerHolders = new Set<number>();
  for (const ci of view.ctx.cities) {
    if (!underThreat(view, ci.city)) continue;
    const holder = combat.find((u) => hexEquals(u.hex, ci.city.center));
    if (!holder) continue;
    centerHolders.add(holder.id);
    taken.add(holder.id);
    defenders.set(holder.id, ci.city);
  }
  for (const ci of view.ctx.cities) {
    const held = [...defenders.values()].filter((c) => c.id === ci.city.id).length;
    const wanted = defendersWanted(view, ci.city) - held;
    const sorted = combat
      .filter((u) => !taken.has(u.id))
      .sort(
        (a, b) => distance(a.hex, ci.city.center) - distance(b.hex, ci.city.center) || a.id - b.id,
      );
    for (const u of sorted.slice(0, Math.max(0, wanted))) {
      taken.add(u.id);
      defenders.set(u.id, ci.city);
    }
  }
  const roles: Roles = {
    defenders,
    centerHolders,
    army: combat.filter((u) => !taken.has(u.id)),
    scouts: view.units.filter((u) => u.type === 'scout'),
  };
  roleCache.set(view, roles);
  return roles;
}

const idx = (view: View, h: Hex): number => tileIndex(view.state.map, h);

/** A visible enemy combat unit is near the city. */
function underThreat(view: View, city: City): boolean {
  return view.enemies.some((e) => isCombat(e) && distance(e.hex, city.center) <= M.threatRadius);
}

/** Has the unit movement left and no command yet this turn? */
function movable(ctx: AiContext, u: Unit): boolean {
  if (u.attacked || ctx.skip.has(`cmd:${u.id}`)) return false;
  return u.movesLeft > 0 || !u.hasMoved;
}

/**
 * Can the unit still be given a movement command now? A unit that is capturing a city holds its
 * ground until the next turn.
 */
function ready(ctx: AiContext, u: Unit): boolean {
  return !u.order && u.capturing === null && movable(ctx, u);
}

function cmd(
  u: Unit,
  action: Candidate['action'],
  utility: number,
  reason: string,
  suffix: string,
): Candidate {
  return {
    action,
    utility,
    reason,
    key: `cmd:${u.id}:${suffix}`,
    group: `cmd:${u.id}`,
    once: true,
  };
}

function favorable(p: CombatPreview): boolean {
  return p.damage > 0 && p.damage >= p.counter && !p.attackerDies;
}

/** The fight as if the unit stood on `at` (only the distance for the counterattack changes). */
function previewFrom(state: GameState, u: Unit, at: Hex, target: Unit): CombatPreview {
  const moved: GameState = {
    ...state,
    units: state.units.map((x) => (x.id === u.id ? { ...x, hex: at } : x)),
  };
  return combatPreview(moved, u.id, target.id);
}

/** Would an order of this unit end a turn on an enemy city center in peace time? */
function riskyPlan(view: View, plan: OrderPlan): boolean {
  return view.peace && plan.stops.some((s) => s.turn <= 1 && isEnemyCenter(view, s.hex));
}

function stopsOnEnemyCity(view: View, plan: OrderPlan): boolean {
  return plan.stops.some((s) => s.turn <= 1 && isEnemyCenter(view, s.hex));
}

/** The nearest free tile at or around the nearest own city center. */
function homeTile(view: View, from: Hex): Hex | null {
  const centers = ownCenters(view);
  if (centers.length === 0) return null;
  const center = [...centers].sort((a, b) => distance(a, from) - distance(b, from))[0];
  return [center, ...neighbors(center)].find((h) => freeKnown(view, h)) ?? null;
}

// --- Peace guard ---------------------------------------------------------------------------

function peaceGuard(view: View): Candidate[] {
  if (!view.peace) return [];
  const out: Candidate[] = [];
  const { state, ctx } = view;
  for (const u of view.units) {
    if (u.capturing !== null && !u.order && movable(ctx, u)) {
      const away = reachableTiles(state, u.id, { ignoreHiddenUnits: true }).find(
        (r) => !isEnemyCenter(view, r.hex),
      );
      if (away) {
        out.push(
          cmd(
            u,
            { type: 'move', unitId: u.id, to: away.hex },
            M.utility.peaceGuard,
            'step off a city (peace)',
            'guard',
          ),
        );
      }
    }
    if (u.order && !ctx.skip.has(`guard:${u.id}`)) {
      const plan = planMoveOrder(state, u.id, u.order.to, { knownOnly: true });
      if (plan.ok && riskyPlan(view, plan.plan)) {
        out.push({
          action: { type: 'cancelOrder', unitId: u.id },
          utility: M.utility.peaceGuard,
          reason: 'order would end on an enemy city (peace)',
          key: `guard:${u.id}`,
          once: true,
        });
      }
    }
  }
  return out;
}

// --- Exploring -----------------------------------------------------------------------------

function exploreCandidates(view: View, roles: Roles): Candidate[] {
  const out: Candidate[] = [];
  const { state, ctx } = view;
  const shooters = knownEnemyShooters(view);
  for (const u of roles.scouts) {
    if (!ready(ctx, u)) continue;
    const others = roles.scouts.filter((s) => s.id !== u.id).map((s) => s.order?.to ?? s.hex);
    const { order } = landSearch(view, u.hex);
    let tries = 0;
    for (const i of order) {
      if (tries >= M.frontierTries) break;
      const tile = hexAtIndex(state.map, i);
      if (
        !neighbors(tile).some((n) => {
          const ni = idx(view, n);
          return ni >= 0 && !view.explored[ni];
        })
      )
        continue;
      if (view.occupied.has(i)) continue;
      // Scouts explore; they never stand on an enemy city (that would capture it).
      if (isEnemyCenter(view, tile)) continue;
      if (nearestDistance(tile, others) < M.scoutSpread) continue;
      const plan = planMoveOrder(state, u.id, tile, { knownOnly: true });
      if (!plan.ok || stopsOnEnemyCity(view, plan.plan)) continue;
      // Soft penalty: do not end the move where known enemy cities or towers can shoot.
      const shot = shooters.some((b) => distance(b.hex, tile) <= militaryConfig.defense.range);
      out.push(
        cmd(
          u,
          { type: 'setOrder', unitId: u.id, to: tile },
          M.utility.explore - tries - (shot ? M.fireAvoidPenalty : 0),
          'explore',
          `explore:${tile.q},${tile.r}`,
        ),
      );
      tries += 1;
    }
  }
  return out;
}

// --- Defending -----------------------------------------------------------------------------

/** Damage and counterattack that are not pointless suicide. */
const worthStriking = (p: CombatPreview): boolean => !p.attackerDies || p.defenderDies;

/** Order: units that kill first, then those without a counterattack, then by damage. */
function rescueUtility(p: CombatPreview): number {
  return (
    M.utility.rescue +
    (p.defenderDies ? M.rescueKillBonus : 0) +
    (p.counter === 0 ? M.rescueNoCounterBonus : 0) +
    p.damage
  );
}

/** The best tile to move to and hit the target from, or null. */
function strikeTile(view: View, u: Unit, target: Unit): { hex: Hex; p: CombatPreview } | null {
  const { state } = view;
  const range = UNITS[u.type].range;
  const options = reachableTiles(state, u.id, { ignoreHiddenUnits: true })
    .filter((r) => {
      const d = distance(r.hex, target.hex);
      // In peace time the rescue must not start a capture of its own.
      return (
        r.kind === undefined && d >= 1 && d <= range && !(view.peace && isEnemyCenter(view, r.hex))
      );
    })
    .map((r) => {
      const terrain = terrainAt(state.map, r.hex);
      return {
        hex: r.hex,
        p: previewFrom(state, u, r.hex, target),
        cover: (terrain && TERRAIN[terrain].defenseBonus) || 1,
        cost: r.cost,
      };
    })
    .filter((o) => worthStriking(o.p))
    .sort(
      (a, b) =>
        b.p.damage - a.p.damage ||
        a.p.counter - b.p.counter ||
        b.cover - a.cover ||
        a.cost - b.cost ||
        idx(view, a.hex) - idx(view, b.hex),
    );
  return options[0] ?? null;
}

/**
 * A city being captured is only saved by killing the capturer: every combat unit that can hit it
 * does, whatever its role and also in peace time (self-defence against this unit only).
 */
function rescueCandidates(view: View, roles: Roles): Candidate[] {
  const out: Candidate[] = [];
  const { state, ctx } = view;
  for (const { unit: capturer } of captureThreats(state, view.me)) {
    for (const u of view.units) {
      if (!isCombat(u) || ctx.skip.has(`atk:${u.id}`)) continue;
      if (!canStrike(state, u.id, capturer.id)) continue;
      if (attackTargets(state, u.id).some((t) => t.id === capturer.id)) {
        const p = combatPreview(state, u.id, capturer.id);
        if (worthStriking(p)) {
          out.push({
            action: { type: 'attack', unitId: u.id, targetId: capturer.id },
            utility: rescueUtility(p),
            reason: 'save the city',
            key: `atk:${u.id}:${capturer.id}`,
            group: `atk:${u.id}`,
            once: true,
          });
          continue;
        }
      }
      // Walk there first (this also ends a move order); the attack follows in a later step.
      if (u.capturing !== null || roles.centerHolders.has(u.id) || !movable(ctx, u)) continue;
      const spot = strikeTile(view, u, capturer);
      if (!spot) continue;
      out.push(
        cmd(
          u,
          { type: 'move', unitId: u.id, to: spot.hex },
          rescueUtility(spot.p),
          'move to save the city',
          `rescue:${spot.hex.q},${spot.hex.r}`,
        ),
      );
    }
  }
  return out;
}

/** An empty center is what an attacker needs: put a defender on it while enemies are near. */
function centerGuards(view: View, roles: Roles): Candidate[] {
  const out: Candidate[] = [];
  const { state, ctx } = view;
  for (const u of view.units) {
    // A holder with an order would walk off at the start of the next turn.
    if (!roles.centerHolders.has(u.id) || !u.order || ctx.skip.has(`guard:${u.id}`)) continue;
    out.push({
      action: { type: 'cancelOrder', unitId: u.id },
      utility: M.utility.holdCenter,
      reason: 'stay in the threatened city',
      key: `guard:${u.id}`,
      once: true,
    });
  }
  const value = (u: Unit): number => hpShare(u) * UNITS[u.type].defense;
  for (const { city } of ctx.cities) {
    if (view.occupied.has(idx(view, city.center)) || !underThreat(view, city)) continue;
    const best = view.units
      .filter(
        (u) =>
          roles.defenders.get(u.id)?.id === city.id &&
          !roles.centerHolders.has(u.id) &&
          u.capturing === null &&
          movable(ctx, u) &&
          reachableTiles(state, u.id, { ignoreHiddenUnits: true }).some((r) =>
            hexEquals(r.hex, city.center),
          ),
      )
      .sort((a, b) => value(b) - value(a) || a.id - b.id)[0];
    if (!best) continue;
    out.push(
      cmd(
        best,
        { type: 'move', unitId: best.id, to: city.center },
        M.utility.holdCenter,
        'occupy the city center',
        `center:${city.id}`,
      ),
    );
  }
  return out;
}

function defendPosts(view: View, roles: Roles): Candidate[] {
  const out: Candidate[] = [];
  for (const [id, city] of roles.defenders) {
    const u = view.units.find((x) => x.id === id);
    if (!u || !ready(view.ctx, u)) continue;
    if (distance(u.hex, city.center) <= 1) continue;
    // Only a post the unit can actually walk to (a defender may be cut off on another island).
    const post = [city.center, ...neighbors(city.center)].find(
      (h) => freeKnown(view, h) && planMoveOrder(view.ctx.state, u.id, h, { knownOnly: true }).ok,
    );
    if (!post) continue;
    out.push(
      cmd(
        u,
        { type: 'setOrder', unitId: u.id, to: post },
        M.utility.defendPost,
        'go to the city',
        `post:${post.q},${post.r}`,
      ),
    );
  }
  return out;
}

// --- Fighting ------------------------------------------------------------------------------

function attackCandidates(view: View): Candidate[] {
  if (view.peace) return [];
  const out: Candidate[] = [];
  for (const u of view.units) {
    if (!isCombat(u) || u.attacked || view.ctx.skip.has(`atk:${u.id}`)) continue;
    for (const t of attackTargets(view.state, u.id)) {
      if (!view.visible[idx(view, t.hex)]) continue;
      const p = combatPreview(view.state, u.id, t.id);
      if (!favorable(p)) continue;
      out.push({
        action: { type: 'attack', unitId: u.id, targetId: t.id },
        utility:
          M.utility.attack +
          p.damage * M.attackDamageWeight -
          p.counter * M.attackCounterWeight +
          (p.defenderDies ? M.attackKillBonus : 0),
        reason: `attack ${t.type}`,
        key: `atk:${u.id}:${t.id}`,
        group: `atk:${u.id}`,
        once: true,
      });
    }
    // Enemy watchtowers on visible tiles (no counterattack).
    for (const b of towerTargets(view.state, u.id)) {
      if (!view.visible[idx(view, b.hex)]) continue;
      const p = towerCombatPreview(view.state, u.id, b.id);
      if (p.damage <= 0) continue;
      out.push({
        action: { type: 'attackTower', unitId: u.id, buildingId: b.id },
        utility:
          (M.utility.attack + p.damage * M.attackDamageWeight) * M.attackTowerFactor +
          (p.defenderDies ? M.attackKillBonus : 0),
        reason: 'attack borderTower',
        key: `atk:${u.id}:t${b.id}`,
        group: `atk:${u.id}`,
        once: true,
      });
    }
  }
  return out;
}

interface Offense {
  targets: City[];
  on: boolean;
  /** Army units near the first target. */
  engaged: Unit[];
  active: Unit[];
}

function offenseOf(view: View, roles: Roles): Offense | null {
  if (view.peace || view.enemyCities.length === 0) return null;
  const centers = ownCenters(view);
  const targets = [...view.enemyCities].sort(
    (a, b) =>
      nearestDistance(a.center, centers) - nearestDistance(b.center, centers) || a.id - b.id,
  );
  // Units that are healing in the own territory stay out of the army.
  const active = roles.army.filter((u) => !(hpShare(u) < M.rejoinHp && ownTerritory(view, u.hex)));
  const first = targets[0];
  const engaged = active.filter((u) => distance(u.hex, first.center) <= M.engageRadius);
  const minSize = engaged.length > 0 ? M.armyMinSizeEngaged : M.armyMinSize;
  let enemy = view.visible[idx(view, first.center)] ? 0 : M.assumedCityDefense;
  for (const e of view.enemies) {
    if (e.type === 'settler') continue;
    if (distance(e.hex, first.center) <= M.targetStrengthRadius) enemy += strength(e);
  }
  // The target's fire: its city center and the known watchtowers of that city.
  enemy += M.fireStrengthWeight * cityFire(view, first);
  const mine = active.reduce((sum, u) => sum + strength(u), 0);
  const ratio =
    M.attackRatio[view.ctx.personality] * (engaged.length > 0 ? M.engagedRatioFactor : 1);
  return { targets, on: active.length >= minSize && mine >= ratio * enemy, engaged, active };
}

/** Damage per turn of the city's center and its known watchtowers (what the army must endure). */
function cityFire(view: View, city: City): number {
  const center = view.state.buildings.find((b) => b.id === city.id);
  let total = center ? shotDamage(view.state, center) : 0;
  for (const b of knownEnemyShooters(view)) {
    if (b.type === 'borderTower' && view.state.tileCity[idx(view, b.hex)] === city.id) {
      total += shotDamage(view.state, b);
    }
  }
  return total;
}

function armyCandidates(view: View, roles: Roles): Candidate[] {
  const out: Candidate[] = [];
  const { state, ctx } = view;
  const offense = offenseOf(view, roles);
  const activeIds = new Set(offense?.active.map((u) => u.id));
  const engagedIds = new Set(offense?.engaged.map((u) => u.id));
  let k = 0;
  for (const u of roles.army) {
    // Badly wounded and not at home: leave the fight.
    if (ready(ctx, u) && hpShare(u) < M.retreatHp && !ownTerritory(view, u.hex)) {
      const home = homeTile(view, u.hex);
      if (home)
        out.push(
          cmd(
            u,
            { type: 'setOrder', unitId: u.id, to: home },
            M.utility.retreat,
            'retreat',
            'retreat',
          ),
        );
      continue;
    }
    if (!offense || !activeIds.has(u.id)) {
      // Not part of an attack: go home if stuck outside.
      if (ready(ctx, u) && !ownTerritory(view, u.hex) && hpShare(u) < M.rejoinHp) {
        const home = homeTile(view, u.hex);
        if (home)
          out.push(
            cmd(
              u,
              { type: 'setOrder', unitId: u.id, to: home },
              M.utility.goHome,
              'go home to heal',
              'home',
            ),
          );
      }
      continue;
    }
    if (!ready(ctx, u)) continue;
    if (!offense.on && !engagedIds.has(u.id)) {
      if (!ownTerritory(view, u.hex)) {
        const home = homeTile(view, u.hex);
        if (home)
          out.push(
            cmd(
              u,
              { type: 'setOrder', unitId: u.id, to: home },
              M.utility.goHome,
              'go home (no attack)',
              'home',
            ),
          );
      }
      continue;
    }
    if (!offense.on) continue;
    const reach = reachableTiles(state, u.id, { ignoreHiddenUnits: true });
    // Capture an empty enemy city center.
    if (UNITS[u.type].canCapture) {
      for (const c of offense.targets) {
        if (view.occupied.has(idx(view, c.center))) continue;
        if (reach.some((r) => hexEquals(r.hex, c.center))) {
          out.push(
            cmd(
              u,
              { type: 'move', unitId: u.id, to: c.center },
              M.utility.capture,
              'capture the city',
              `capture:${c.id}`,
            ),
          );
        }
      }
    }
    // Step to a spot from which a favorable attack is possible.
    let best: { hex: Hex; value: number; target: Unit } | null = null;
    const range = UNITS[u.type].range;
    for (const e of view.enemies) {
      if (distance(u.hex, e.hex) > M.attackSearchRange) continue;
      for (const r of reach) {
        const d = distance(r.hex, e.hex);
        if (d < 1 || d > range) continue;
        const p = previewFrom(state, u, r.hex, e);
        if (!favorable(p)) continue;
        const terrain = terrainAt(state.map, r.hex);
        const cover = (terrain && TERRAIN[terrain].defenseBonus) || 1;
        const value =
          p.damage -
          p.counter +
          cover +
          (p.defenderDies ? M.positionKillBonus : 0) -
          r.cost * M.positionCostPenalty;
        if (!best || value > best.value) best = { hex: r.hex, value, target: e };
      }
    }
    if (best && !hexEquals(best.hex, u.hex)) {
      out.push(
        cmd(
          u,
          { type: 'move', unitId: u.id, to: best.hex },
          M.utility.moveToAttack + best.value,
          `move to attack ${best.target.type}`,
          'attackpos',
        ),
      );
    }
    // March towards the target (units already close fight instead).
    const first = offense.targets[0];
    if (distance(u.hex, first.center) > M.marchStopDistance) {
      offense.targets.slice(0, M.marchTargets).forEach((target, t) => {
        const stage = stagingTiles(view, target);
        if (stage.length === 0) return;
        const to = stage[k % stage.length];
        if (hexEquals(to, u.hex)) return;
        // No way there (e.g. a city on another island): do not order a march that must fail.
        const planned = planMoveOrder(state, u.id, to, { knownOnly: true });
        if (!planned.ok && planned.error.code === 'noPath') {
          // Maybe an enemy watchtower closes a narrow passage: march up to it, then attack it.
          const front = towerApproach(view, u, to);
          if (!front) return;
          out.push(
            cmd(
              u,
              { type: 'setOrder', unitId: u.id, to: front },
              M.utility.march - t,
              `march on the watchtower blocking the way to city ${target.id}`,
              `march:${target.id}`,
            ),
          );
          return;
        }
        out.push(
          cmd(
            u,
            { type: 'setOrder', unitId: u.id, to },
            M.utility.march - t,
            `march on city ${target.id}`,
            `march:${target.id}`,
          ),
        );
      });
    }
    k += 1;
  }
  return out;
}

/**
 * Enemy watchtowers block movement, so a tower on a narrow land bridge leaves no path. If a path
 * exists when the known enemy towers are treated as passable, returns a free reachable tile next
 * to the first tower on it (the attack on the tower then follows once the unit stands there).
 * Null if towers are not the problem or the unit already stands next to the tower.
 */
function towerApproach(view: View, u: Unit, to: Hex): Hex | null {
  const { state } = view;
  const towers = state.buildings.filter(
    (b) => b.type === 'borderTower' && b.owner !== view.me && view.explored[idx(view, b.hex)],
  );
  if (towers.length === 0) return null;
  const towerAt = (h: Hex): boolean => towers.some((b) => hexEquals(b.hex, h));
  // Own units are no walls here: the way is free again once they move on (or is walked through).
  const through = withOwnUnits(state, u);
  const found = findPath(
    u.hex,
    to,
    (a, b) => {
      if (!towerAt(b)) return stepCost(state, u, a, b, through);
      const terrain = terrainAt(state.map, b);
      return terrain ? TERRAIN[terrain].moveCost : null;
    },
    { minStepCost: militaryConfig.minStepCost },
  );
  if (!found) return null;
  const at = found.path.findIndex((h) => towerAt(h));
  if (at < 1) return null;
  const tower = found.path[at];
  // The tile in front of the tower on the path, else another free tile next to the tower.
  const candidates = [found.path[at - 1], ...neighbors(tower)];
  for (const h of candidates) {
    if (hexEquals(h, u.hex)) return null;
    if (!freeKnown(view, h) || towerAt(h)) continue;
    if (planMoveOrder(state, u.id, h, { knownOnly: true }).ok) return h;
  }
  return null;
}

/** Free tiles next to the target city center, the ones closest to home first. */
function stagingTiles(view: View, target: City): Hex[] {
  const centers = ownCenters(view);
  return neighbors(target.center)
    .filter((h) => freeKnown(view, h))
    .sort(
      (a, b) =>
        nearestDistance(a, centers) - nearestDistance(b, centers) || idx(view, a) - idx(view, b),
    );
}

/** All unit candidates of the AI (settlers have their own generator). */
export function unitCandidates(ctx: AiContext): Candidate[] {
  const view = viewOf(ctx);
  const roles = rolesOf(view);
  return [
    ...peaceGuard(view),
    ...rescueCandidates(view, roles),
    ...centerGuards(view, roles),
    ...exploreCandidates(view, roles),
    ...defendPosts(view, roles),
    ...attackCandidates(view),
    ...armyCandidates(view, roles),
  ];
}
