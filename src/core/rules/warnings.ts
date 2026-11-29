// Warning list: things that need the player's attention (shown next to the End-turn button).
// Pure and deterministic; the texts live in the UI (src/ui/warningText.ts).

import { economyConfig, populationConfig, type BuildingId, type GoodId } from '../../data';
import type { Hex } from '../hex';
import type { GameState, PlayerId } from '../state';
import { economyOverview, type EconomyOverview } from './economy';
import { previewProduction, type TurnReport } from './production';
import { housing, workersNeeded } from './workers';

export type Warning =
  /** An enemy unit stands on the center of own city `cityId` and is capturing it (most urgent). */
  | { kind: 'beingCaptured'; cityId: number; nameIndex: number; by: PlayerId; hex: Hex }
  /** `count` settlers wait for orders; `unitId` is the first one. */
  | { kind: 'settlerWaiting'; unitId: number; count: number }
  /** A city has no room left and would otherwise grow. */
  | { kind: 'cityFull'; cityId: number; nameIndex: number }
  /** Food (fish + grain) is shrinking and runs out in `turns` turns (0 = this turn). */
  | { kind: 'foodRunsOut'; turns: number }
  /** Drachmas are shrinking (soldiers' pay) and run out in `turns` turns (0 = this turn). */
  | { kind: 'payRunsOut'; turns: number }
  /** `count` residents have no job; `paused` = paused buildings that need workers (could use them). */
  | { kind: 'idleWorkers'; count: number; paused: number }
  /** `count` buildings have no road to a storehouse; `hex` is the first one. */
  | { kind: 'notConnected'; count: number; hex: Hex }
  /** `count` workshops lack input; the first one is `building` and lacks `good`. */
  | { kind: 'missingInput'; count: number; building: BuildingId; good: GoodId };

/**
 * All warnings of the player in a fixed order: food, pay, full cities (by city id), idle workers,
 * buildings without a road, workshops without input. Pass the overview / production report you
 * already have to save work; both are computed when left out.
 */
export function warnings(
  state: GameState,
  player: PlayerId,
  ctx: { overview?: EconomyOverview; production?: TurnReport } = {},
): Warning[] {
  const overview = ctx.overview ?? economyOverview(state, player);
  const production = ctx.production ?? previewProduction(state, player);
  const cfg = economyConfig.warnings;
  const list: Warning[] = [];

  // Cities being captured right now: the most urgent news, always first.
  for (const city of state.cities.filter((c) => c.owner === player).sort((a, b) => a.id - b.id)) {
    const capturer = state.units.find(
      (u) =>
        u.owner !== player &&
        u.capturing === city.id &&
        u.hex.q === city.center.q &&
        u.hex.r === city.center.r,
    );
    if (capturer) {
      list.push({
        kind: 'beingCaptured',
        cityId: city.id,
        nameIndex: city.nameIndex,
        by: capturer.owner,
        hex: city.center,
      });
    }
  }

  // Food: net, stock and this turn's production summed over the food goods.
  let foodNet = 0;
  let foodStock = 0;
  let foodMade = 0;
  for (const id of populationConfig.foodOrder) {
    const flow = overview.goods.find((g) => g.good === id);
    if (!flow) continue;
    foodNet += flow.net;
    foodStock += flow.stock;
    foodMade += flow.produced.reduce((sum, p) => sum + p.amount, 0);
  }
  // What the residents need this turn. The overview books only the food that was really eaten,
  // so an empty stock shows no negative net; compare with the need directly.
  const foodNeed = state.cities
    .filter((c) => c.owner === player)
    .reduce((sum, c) => sum + Math.ceil(c.residents / populationConfig.residentsPerFood), 0);
  const starving = foodStock + foodMade < foodNeed;
  if (starving) {
    list.push({ kind: 'foodRunsOut', turns: 0 });
  } else if (foodNet < 0) {
    const turns = Math.floor(foodStock / -foodNet);
    if (turns <= cfg.foodTurns) list.push({ kind: 'foodRunsOut', turns });
  }

  const pay = overview.goods.find((g) => g.good === 'drachmas');
  if (pay && pay.turnsLeft !== null && pay.turnsLeft <= cfg.payTurns) {
    list.push({ kind: 'payRunsOut', turns: pay.turnsLeft });
  }

  // A full city only matters while the food covers this turn (a starving city would not grow),
  // and not while many workers are idle: then another house is not what the player needs.
  const idleWarning = overview.workers.free >= cfg.idleWorkers;
  if (!starving && !idleWarning) {
    for (const city of state.cities.filter((c) => c.owner === player).sort((a, b) => a.id - b.id)) {
      if (city.residents >= housing(state, city.id)) {
        list.push({ kind: 'cityFull', cityId: city.id, nameIndex: city.nameIndex });
      }
    }
  }

  if (idleWarning) {
    const paused = state.buildings.filter(
      (b) => b.owner === player && b.paused && workersNeeded(b) > 0,
    ).length;
    list.push({ kind: 'idleWorkers', count: overview.workers.free, paused });
  }

  // Building problems, in building-id order.
  const owned = state.buildings.filter((b) => b.owner === player).sort((a, b) => a.id - b.id);
  const status = new Map(production.buildings.map((r) => [r.buildingId, r.status]));
  let disconnected = 0;
  let firstDisconnected: Hex | null = null;
  let starved = 0;
  let firstStarved: { building: BuildingId; good: GoodId } | null = null;
  for (const b of owned) {
    const st = status.get(b.id);
    if (st?.kind === 'notConnected') {
      disconnected += 1;
      firstDisconnected ??= b.hex;
    } else if (st?.kind === 'missingInput') {
      starved += 1;
      const good = (Object.keys(st.missing) as GoodId[]).find((g) => (st.missing[g] ?? 0) > 0);
      if (!firstStarved && good) firstStarved = { building: b.type, good };
    }
  }
  if (disconnected > 0 && firstDisconnected) {
    list.push({ kind: 'notConnected', count: disconnected, hex: firstDisconnected });
  }
  if (starved > 0 && firstStarved) {
    list.push({ kind: 'missingInput', count: starved, ...firstStarved });
  }
  const waiting = state.units
    .filter(
      (u) =>
        u.owner === player &&
        u.type === 'settler' &&
        !u.order &&
        !u.hasMoved &&
        !u.acted &&
        (u.idleTurns ?? 0) >= cfg.settlerIdleTurns,
    )
    .sort((a, b) => a.id - b.id);
  if (waiting.length > 0) {
    list.push({ kind: 'settlerWaiting', unitId: waiting[0].id, count: waiting.length });
  }
  return list;
}
