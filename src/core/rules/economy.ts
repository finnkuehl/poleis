// Economy overview: where every good comes from and where it goes in the next turn.
// Estimated on a copy of the state the same way endTurn runs it (production, residents, units).

import {
  BUILDINGS,
  GOOD_IDS,
  militaryConfig,
  populationConfig,
  type BuildingCategory,
  type BuildingId,
  type GoodId,
  type Goods,
  type Stock,
} from '../../data';
import type { GameState, PlayerId } from '../state';
import { connectedBuildingIds } from './connection';
import { runPopulation } from './population';
import { runProduction } from './production';
import { runUpkeep } from './units';
import { assignWorkers, housing, population, workersNeeded } from './workers';

export interface GoodFlow {
  good: GoodId;
  stock: number;
  /** source = BuildingId (aggregated per building type) or 'taxes'; count = buildings of that type. */
  produced: { source: string; amount: number; count: number }[];
  /** detail = BuildingId for buildings, the good for needs. */
  consumed: {
    source: 'building' | 'residents' | 'units' | 'needs';
    detail?: string;
    amount: number;
    count: number;
  }[];
  /** Net change per turn. */
  net: number;
  /** When net < 0: full turns the stock lasts (floor(stock / -net)), else null. */
  turnsLeft: number | null;
}

export interface WorkerSummary {
  residents: number;
  housing: number;
  working: number;
  free: number;
  /** Workers still needed by connected, unpaused buildings that did not get a full crew. */
  missing: number;
}

/** One row of the overview: all of the player's buildings of one type. */
export interface BuildingRow {
  type: BuildingId;
  category: BuildingCategory;
  count: number;
  /** Buildings that are not paused. */
  active: number;
  /** Active buildings that are connected and have their full crew. */
  working: number;
  /** Workers assigned to / needed by the active buildings of this type. */
  workersAssigned: number;
  workersNeeded: number;
  /** Goods made / used per turn by all buildings of this type. */
  produced: Goods;
  consumed: Goods;
  problems: { notConnected: number; missingWorkers: number; missingInput: number };
  /** A running building that needs workers exists (the "-" button works). */
  canPause: boolean;
  /** A paused building exists (the "+" button works). */
  canWake: boolean;
}

export interface EconomyOverview {
  goods: GoodFlow[];
  /** One row per building type with workers or goods flows, in category order. */
  buildings: BuildingRow[];
  workers: WorkerSummary;
}

/** Worker numbers of the player (changes nothing). */
export function workerSummary(state: GameState, player: PlayerId): WorkerSummary {
  const connected = connectedBuildingIds(state, player);
  const assigned = assignWorkers(state, player, connected);
  let working = 0;
  let missing = 0;
  for (const b of state.buildings) {
    if (b.owner !== player) continue;
    const got = assigned[b.id] ?? 0;
    working += got;
    const needed = workersNeeded(b);
    if (!b.paused && connected.has(b.id) && needed > 0 && got < needed) missing += needed - got;
  }
  const residents = population(state, player);
  let housingSum = 0;
  for (const c of state.cities) if (c.owner === player) housingSum += housing(state, c.id);
  return {
    residents,
    housing: housingSum,
    working,
    free: Math.max(0, residents - working),
    missing,
  };
}

type Produced = GoodFlow['produced'][number];
type Consumed = GoodFlow['consumed'][number];

/** Estimates the next turn's flows per good. The passed state is never changed. */
export function economyOverview(state: GameState, player: PlayerId): EconomyOverview {
  const workers = workerSummary(state, player);
  const me = state.players.find((p) => p.id === player);
  if (!me) throw new Error(`Unknown player ${player}`);
  const real = me.goods;

  const sim = structuredClone(state);
  const stock: Stock = sim.players.find((p) => p.id === player)!.goods;
  const produced = new Map<GoodId, Produced[]>();
  const consumed = new Map<GoodId, Consumed[]>();

  const addProduced = (good: GoodId, source: string, amount: number, count = 1): void => {
    if (amount <= 0) return;
    const list = produced.get(good) ?? [];
    const found = list.find((p) => p.source === source);
    if (found) {
      found.amount += amount;
      found.count += count;
    } else list.push({ source, amount, count });
    produced.set(good, list);
  };
  const addConsumed = (
    good: GoodId,
    source: Consumed['source'],
    detail: string | undefined,
    amount: number,
    count = 1,
  ): void => {
    if (amount <= 0) return;
    const list = consumed.get(good) ?? [];
    const found = list.find((c) => c.source === source && c.detail === detail);
    if (found) {
      found.amount += amount;
      found.count += count;
    } else list.push({ source, detail, amount, count });
    consumed.set(good, list);
  };

  // 1. Production, attributed per building type.
  const connected = connectedBuildingIds(state, player);
  const crews = assignWorkers(state, player, connected);
  const report = runProduction(sim, player);
  const rowMap = new Map<BuildingId, BuildingRow>();
  for (const b of state.buildings) {
    if (b.owner !== player) continue;
    const def = BUILDINGS[b.type];
    const hasFlow = Object.keys(def.inputs).length > 0 || Object.keys(def.outputs).length > 0;
    if (def.workers <= 0 && !hasFlow) continue;
    let row = rowMap.get(b.type);
    if (!row) {
      row = {
        type: b.type,
        category: def.category,
        count: 0,
        active: 0,
        working: 0,
        workersAssigned: 0,
        workersNeeded: 0,
        produced: {},
        consumed: {},
        problems: { notConnected: 0, missingWorkers: 0, missingInput: 0 },
        canPause: false,
        canWake: false,
      };
      rowMap.set(b.type, row);
    }
    const needed = workersNeeded(b);
    row.count += 1;
    if (b.paused) {
      if (needed > 0) row.canWake = true;
      continue;
    }
    row.active += 1;
    if (needed > 0) row.canPause = true;
    const got = crews[b.id] ?? 0;
    row.workersAssigned += got;
    // Like the workers summary: a building without a road gets no workers and does not count
    // as needing them (its problem line says "not connected" instead).
    if (connected.has(b.id)) row.workersNeeded += needed;
    if (connected.has(b.id) && got >= needed) row.working += 1;
  }
  for (const br of report.buildings) {
    const b = sim.buildings.find((x) => x.id === br.buildingId);
    const row = b && rowMap.get(b.type);
    if (!b || !row) continue;
    for (const id of GOOD_IDS) {
      if (br.produced[id]) row.produced[id] = (row.produced[id] ?? 0) + br.produced[id];
      if (br.consumed[id]) row.consumed[id] = (row.consumed[id] ?? 0) + br.consumed[id];
    }
    if (br.status.kind === 'notConnected') row.problems.notConnected += 1;
    else if (br.status.kind === 'missingWorkers') row.problems.missingWorkers += 1;
    else if (br.status.kind === 'missingInput') row.problems.missingInput += 1;
  }
  for (const br of report.buildings) {
    const type: BuildingId | undefined = sim.buildings.find((b) => b.id === br.buildingId)?.type;
    if (!type) continue;
    for (const id of GOOD_IDS) {
      addProduced(id, type, br.produced[id] ?? 0);
      addConsumed(id, 'building', type, br.consumed[id] ?? 0);
    }
  }

  // 2. Residents: food, needs, taxes.
  for (const cr of runPopulation(sim, player)) {
    for (const id of GOOD_IDS) {
      addConsumed(id, 'residents', undefined, cr.foodEaten[id] ?? 0);
      addConsumed(id, 'needs', id, cr.needsConsumed[id] ?? 0);
    }
    addProduced('drachmas', 'taxes', cr.taxes);
  }

  // 3. Unit upkeep, booked at the full amount due: the units on the map plus the queued ones
  // (they spawn before the upkeep at the next turn start). A shortfall is not hidden by the
  // stock: it shows as a negative net, so "runs out" works.
  const upkeep = runUpkeep(sim, player, stock);
  const unitsDue =
    state.units.filter((u) => u.owner === player).length +
    state.training.filter((t) => t.owner === player).length;
  let foodBooked = 0;
  for (const id of GOOD_IDS) {
    const eaten = upkeep.upkeepEaten[id] ?? 0;
    foodBooked += eaten;
    addConsumed(id, 'units', undefined, eaten);
  }
  // Food the stock could not cover (and the queued units' food) goes to the first food good.
  addConsumed(
    populationConfig.foodOrder[0],
    'units',
    undefined,
    unitsDue * militaryConfig.upkeepFood - foodBooked,
  );
  addConsumed('drachmas', 'units', undefined, unitsDue * militaryConfig.upkeepDrachmas);

  const goods: GoodFlow[] = [];
  for (const id of GOOD_IDS) {
    const p = produced.get(id) ?? [];
    const c = consumed.get(id) ?? [];
    const net = p.reduce((s, x) => s + x.amount, 0) - c.reduce((s, x) => s + x.amount, 0);
    if (real[id] <= 0 && p.length === 0 && c.length === 0) continue;
    goods.push({
      good: id,
      stock: real[id],
      produced: p,
      consumed: c,
      net,
      turnsLeft: net < 0 ? Math.floor(real[id] / -net) : null,
    });
  }
  const BUILDING_IDS = Object.keys(BUILDINGS);
  const order: readonly BuildingCategory[] = ['food', 'raw', 'processing', 'city'];
  const buildings = [...rowMap.values()].sort(
    (a, b) =>
      order.indexOf(a.category) - order.indexOf(b.category) ||
      BUILDING_IDS.indexOf(a.type) - BUILDING_IDS.indexOf(b.type),
  );
  return { goods, buildings, workers };
}
