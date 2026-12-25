// Settlers: when to send one out, where to found the new city, and walking there.

import { distance, hexEquals, neighbors, range, type Hex } from '../core/hex';
import { hexAtIndex, inBounds, terrainAt, tileIndex } from '../core/map';
import { advanceCheck, checkFoundCity, inFireRange, planMoveOrder } from '../core/rules';
import type { Building, City, Unit } from '../core/state';
import { aiConfig, militaryConfig, type TerrainId } from '../data';
import type { AiContext } from './context';
import type { Candidate } from './types';
import {
  knownEnemyShooters,
  landSearch,
  nearestDistance,
  ownCenters,
  viewOf,
  walkable,
  type View,
} from './view';

const M = aiConfig.military;

export interface Site {
  hex: Hex;
  score: number;
}

/** Terrain value of a tile for a site (coastal plains count as the coast's value, too). */
function tileValue(t: TerrainId | undefined): number {
  return t ? M.settleTileValue[t] : 0;
}

function siteScore(view: View, h: Hex, pathSteps: number): number {
  const { state } = view;
  let score = 0;
  for (const t of range(h, M.settleSiteRadius)) {
    if (!inBounds(state.map, t)) continue;
    const owner = state.territory[tileIndex(state.map, t)];
    if (owner !== -1 && owner !== view.me) continue;
    score += tileValue(terrainAt(state.map, t));
  }
  const ownDist = nearestDistance(h, ownCenters(view));
  score -= Math.abs(ownDist - M.settlePreferredDistance) * M.settleDistancePenalty;
  score -= pathSteps * M.settlePathPenalty;
  for (const c of view.enemyCities) {
    const d = distance(c.center, h);
    if (d < M.settleEnemyDistance) score -= (M.settleEnemyDistance - d) * M.settleEnemyPenalty;
  }
  return score;
}

/**
 * Plains and hills (what houses and towers need) within the site radius that the new city
 * could use: unowned or ours, no building, no road. A site without them is a dead end.
 */
function openLandAround(view: View, h: Hex): number {
  const { state } = view;
  let n = 0;
  for (const t of range(h, M.settleSiteRadius)) {
    if (!inBounds(state.map, t)) continue;
    const i = tileIndex(state.map, t);
    const owner = state.territory[i];
    if (owner !== -1 && owner !== view.me) continue;
    const terrain = terrainAt(state.map, t);
    if ((terrain === 'plains' || terrain === 'hills') && !state.roads[i]) n += 1;
  }
  return n;
}

/**
 * The best places to found a city, best first (at most `limit`), reachable over explored land
 * from `from`. Only uses explored tiles and known cities.
 */
export function settleSites(view: View, from: Hex, limit = M.settleTries): Site[] {
  const { state } = view;
  // Settlers have 5 HP and no weapons: sites behind enemy fire are not used.
  const shooters = knownEnemyShooters(view);
  const { dist, order } = landSearch(view, from, (h) => shotAt(shooters, h));
  const start = tileIndex(state.map, from);
  const centers = [...ownCenters(view), ...view.enemyCities.map((c) => c.center)];
  const buildingTiles = new Set(state.buildings.map((b) => tileIndex(state.map, b.hex)));
  const sites: (Site & { index: number })[] = [];
  const consider = (i: number): void => {
    const h = hexAtIndex(state.map, i);
    if (terrainAt(state.map, h) !== 'plains') return;
    if (buildingTiles.has(i) || state.roads[i]) return;
    const owner = state.territory[i];
    if (owner !== -1 && owner !== view.me) return;
    if (nearestDistance(h, centers) < militaryConfig.foundMinDistance) return;
    if (nearestDistance(h, ownCenters(view)) > M.settleMaxDistance) return;
    if (openLandAround(view, h) < M.settleMinOpenLand) return;
    const score = siteScore(view, h, dist[i]);
    if (score >= M.settleMinScore) sites.push({ hex: h, score, index: i });
  };
  if (start >= 0 && walkable(state, from)) consider(start);
  for (const i of order) consider(i);
  sites.sort((a, b) => b.score - a.score || a.index - b.index);
  return sites.slice(0, limit).map(({ hex, score }) => ({ hex, score }));
}

/** Settlers alive plus ordered. */
export function settlerCount(ctx: AiContext): number {
  return (
    ctx.state.units.filter((u) => u.owner === ctx.player && u.type === 'settler').length +
    ctx.state.training.filter((t) => t.owner === ctx.player && t.unit === 'settler').length
  );
}

/**
 * Free open land (plains or hills, no building, no road) in the territory of the city's owner
 * around this city: the room for everything that is not a raw-material building.
 */
export function freePlainsOf(ctx: AiContext, city: City): number {
  let counts = freePlainsCache.get(ctx);
  if (!counts) {
    // One pass over the map for all cities (a context is one frozen look at the game).
    counts = new Map<number, number>();
    const map = ctx.state.map;
    const built = new Set(ctx.state.buildings.map((b) => tileIndex(map, b.hex)));
    for (let i = 0; i < map.tiles.length; i++) {
      const id = ctx.state.tileCity[i];
      if (id < 0 || ctx.state.territory[i] !== ctx.player) continue;
      if (
        (map.tiles[i] === 'plains' || map.tiles[i] === 'hills') &&
        !ctx.state.roads[i] &&
        !built.has(i)
      )
        counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    freePlainsCache.set(ctx, counts);
  }
  return counts.get(city.id) ?? 0;
}

/** Free open land per city, per context. */
const freePlainsCache = new WeakMap<AiContext, Map<number, number>>();

/** Has the city (almost) no free plains left? Then it cannot grow where it stands. */
export function isCramped(ctx: AiContext, city: City): boolean {
  return freePlainsOf(ctx, city) < M.crampedFreePlains;
}

/** `allCramped` per context (a context is one frozen look at the game, so the answer holds). */
const crampedCache = new WeakMap<AiContext, boolean>();

/**
 * Has every city of the civilization (almost) no room to grow? Looser than `isCramped`: a few
 * free hills or lone plains tiles do not count as room (farms and houses need a real patch).
 */
export function allCramped(ctx: AiContext): boolean {
  const known = crampedCache.get(ctx);
  if (known !== undefined) return known;
  const result =
    ctx.cities.length > 0 &&
    ctx.cities.every((c) => freePlainsOf(ctx, c.city) < M.extraCitiesFreePlains);
  crampedCache.set(ctx, result);
  return result;
}

/**
 * Most cities (settlers included) the civilization may have now: the personality's cap, plus
 * `extraCitiesWhenCramped` while every city is cramped (the only way left to claim land).
 */
export function cityCap(ctx: AiContext): number {
  const extra = ctx.turn >= M.extraCitiesFromTurn && allCramped(ctx) ? M.extraCitiesWhenCramped : 0;
  return M.maxCities[ctx.personality] + extra;
}

/** May a settler be sent out from this city now (all conditions except the site)? */
export function mayExpandFrom(ctx: AiContext, city: City): boolean {
  if (ctx.cities.length + settlerCount(ctx) >= cityCap(ctx)) return false;
  // A cramped city cannot grow where it stands: it needs only the residents a settler takes
  // (the rule minimum), whatever the food surplus is and whether it waits to advance.
  if (isCramped(ctx, city)) return city.residents >= militaryConfig.settlerMinCityResidents;
  if (city.residents < M.expandMinResidents) return false;
  const waiting = ctx.cities.some((c) => {
    const check = advanceCheck(ctx.state, c.city.id, ctx.production);
    return (
      check !== null &&
      check.to !== null &&
      check.residents.ok &&
      check.supply.ok &&
      !check.canAdvance
    );
  });
  if (waiting && city.residents < M.expandWaitResidents) return false;
  // The food must carry the settler and everybody else.
  return ctx.foodProd - (ctx.foodNeed - ctx.unitCount) >= M.expandMinFoodNet;
}

/** Walking to the site and founding the city, for every own settler that can act. */
export function settlerCandidates(ctx: AiContext): Candidate[] {
  const view = viewOf(ctx);
  const out: Candidate[] = [];
  for (const u of view.units) {
    if (u.type !== 'settler' || u.order || u.attacked) continue;
    const group = `cmd:${u.id}`;
    if (ctx.skip.has(group)) continue;
    const shooters = knownEnemyShooters(view);
    // A settler standing in enemy fire range first walks out of it (it would be shot where it
    // stands, and the fire-free route search finds nothing from inside the range).
    if (shotAt(shooters, u.hex)) {
      const out1 = nearestSafeTile(view, u, shooters);
      if (out1) {
        out.push({
          action: { type: 'setOrder', unitId: u.id, to: out1 },
          utility: M.utility.settleWalk,
          reason: 'settler leaves the enemy fire range',
          key: `cmd:${u.id}:leaveFire`,
          group,
          once: true,
        });
        continue;
      }
    }
    // A site another own settler is already walking to is left to that settler.
    const taken = takenSites(view, u, shooters);
    const sites = settleSites(view, u.hex).filter((s) => !taken.some((t) => hexEquals(t, s.hex)));
    if (sites.length > 0 && hexEquals(sites[0].hex, u.hex) && foundOk(view, u)) {
      out.push(found(u, 'found the city at the chosen site', M.utility.foundCity));
      continue;
    }
    if (sites.length === 0) {
      // No good site: do not waste the settler on a bad one, but do not carry it around forever.
      if (foundOk(view, u))
        out.push(found(u, 'found the city (no better site)', M.foundAnywhereUtility));
      continue;
    }
    sites.forEach((site, k) => {
      if (hexEquals(site.hex, u.hex)) return;
      // Only sites the settler can really walk to (other units may block the way) and only
      // along a route where it never ends a turn in range of an enemy city or watchtower
      // (a settler has no weapons and little HP). Long walks go in safe legs.
      const to = safeLeg(view, u, site.hex, shooters);
      if (!to) return;
      out.push({
        action: { type: 'setOrder', unitId: u.id, to },
        utility: M.utility.settleWalk - k,
        reason: `settler walks to ${site.hex.q},${site.hex.r}`,
        key: `cmd:${u.id}:settle:${site.hex.q},${site.hex.r}`,
        group,
        once: true,
      });
    });
  }
  return out;
}

/**
 * The sites other settlers with a walking order are heading for. The order only holds the
 * next stopover, so the site is read back: the best site of that settler that lies nearest to
 * its stopover (the stopover is the site itself on a short or safe walk).
 */
function takenSites(view: View, me: Unit, shooters: Building[]): Hex[] {
  const taken: Hex[] = [];
  for (const o of view.units) {
    if (o.id === me.id || o.type !== 'settler' || !o.order) continue;
    const to = o.order.to;
    // The other settler may stand in fire range itself: then the search starts outside.
    const from = shotAt(shooters, o.hex) ? (nearestSafeTile(view, o, shooters) ?? o.hex) : o.hex;
    const sites = settleSites(view, from);
    let best: Hex | null = null;
    let bestDistance = Infinity;
    for (const s of sites) {
      const d = distance(s.hex, to);
      if (d < bestDistance) {
        bestDistance = d;
        best = s.hex;
      }
    }
    if (best) taken.push(best);
  }
  return taken;
}

/** The nearest tile outside enemy fire range that the settler can walk to, or null. */
function nearestSafeTile(view: View, u: Unit, shooters: Building[]): Hex | null {
  const { order } = landSearch(view, u.hex);
  for (const i of order) {
    const h = hexAtIndex(view.state.map, i);
    if (shotAt(shooters, h) || view.occupied.has(i)) continue;
    if (planMoveOrder(view.state, u.id, h, { knownOnly: true }).ok) return h;
  }
  return null;
}

/**
 * The farthest tile on a fire-free route from the settler to the site that the game's own
 * route planner reaches without a single stop in enemy fire range (the site itself, if the
 * whole way is safe). Null if there is none.
 */
function safeLeg(view: View, u: Unit, site: Hex, shooters: Building[]): Hex | null {
  const { dist } = landSearch(view, u.hex, (h) => shotAt(shooters, h));
  const map = view.state.map;
  // Walk back from the site along falling distances: a route that avoids all fire.
  const route: Hex[] = [site];
  let current = site;
  while (dist[tileIndex(map, current)] > 0) {
    const d = dist[tileIndex(map, current)];
    const prev = neighbors(current).find((n) => {
      const i = tileIndex(map, n);
      return i >= 0 && dist[i] === d - 1;
    });
    if (!prev) return null;
    route.push(prev);
    current = prev;
  }
  route.reverse();
  // Farthest leg first.
  for (let k = route.length - 1; k >= 1; k--) {
    const plan = planMoveOrder(view.state, u.id, route[k], { knownOnly: true });
    if (plan.ok && !plan.plan.stops.some((stop) => shotAt(shooters, stop.hex))) return route[k];
  }
  return null;
}

/** Can a known enemy city or watchtower shoot at this tile? */
function shotAt(shooters: Building[], h: Hex): boolean {
  return inFireRange(shooters, h);
}

function foundOk(view: View, u: Unit): boolean {
  return checkFoundCity(view.state, view.me, u.id) === null;
}

function found(u: Unit, reason: string, utility: number): Candidate {
  return {
    action: { type: 'foundCity', unitId: u.id },
    utility,
    reason,
    key: `cmd:${u.id}:found`,
    group: `cmd:${u.id}`,
    once: true,
  };
}
