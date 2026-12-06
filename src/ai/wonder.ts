// Wonder crew: pause low-value buildings so the unfinished wonder gets its workers, and
// unpause them once no unfinished wonder is left. The AI pauses nothing else.

import { distance } from '../core/hex';
import { tileIndex } from '../core/map';
import {
  assignWorkers,
  canAfford,
  connectedBuildingIds,
  population,
  workersNeeded,
} from '../core/rules';
import { aiConfig, BUILDINGS } from '../data';
import type { AiContext } from './context';
import type { Candidate } from './types';

const M = aiConfig.military;

/**
 * The wonder is due: allowed by the turn, a Metropolis exists, no wonder yet and all its goods
 * are in stock. Then its placement wish (economy.ts) outranks every other building wish, so a
 * tile freed for it is not taken by something else.
 */
export function wonderDue(ctx: AiContext): boolean {
  return (
    ctx.count.wonder === 0 &&
    ctx.turn >= aiConfig.wonderFromTurn &&
    ctx.cities.some((c) => c.city.level === 'metropolis') &&
    canAfford(ctx.stock, BUILDINGS.wonder.cost)
  );
}

/**
 * The land is usually full when the wonder is due. If the goods are ready, a Metropolis exists
 * but no free tile is left, the AI tears down one house of a Metropolis (the one closest to the
 * city center, so a road is near) to make room: the wonder is worth far more than one house.
 */
function makeRoomCandidates(ctx: AiContext): Candidate[] {
  if (!wonderDue(ctx)) return [];
  if (ctx.placements('wonder').length > 0) return [];
  let best: { hex: (typeof ctx.ownBuildings)[number]['hex']; dist: number; id: number } | null =
    null;
  for (const ci of ctx.cities) {
    if (ci.city.level !== 'metropolis') continue;
    for (const b of ctx.ownBuildings) {
      if (b.type !== 'house') continue;
      if (ctx.state.tileCity[tileIndex(ctx.state.map, b.hex)] !== ci.city.id) continue;
      const dist = distance(b.hex, ci.city.center);
      if (!best || dist < best.dist || (dist === best.dist && b.id < best.id)) {
        best = { hex: b.hex, dist, id: b.id };
      }
    }
  }
  if (!best) return [];
  return [
    {
      action: { type: 'demolish', hex: best.hex },
      utility: aiConfig.utility.wonderMakeRoom,
      reason: 'demolish a house to make room for the wonder',
      key: `wonderRoom:${best.id}`,
      once: true,
      group: 'wonderRoom',
    },
  ];
}

export function wonderCandidates(ctx: AiContext): Candidate[] {
  const { state } = ctx;
  const room = makeRoomCandidates(ctx);
  if (room.length > 0) return room;
  const unfinished = ctx.ownBuildings.find(
    (b) => b.type === 'wonder' && ctx.statusOf.get(b.id) !== 'wonderComplete',
  );
  const out: Candidate[] = [];
  if (!unfinished) {
    for (const b of ctx.ownBuildings) {
      if (b.paused && b.type !== 'wonder') {
        out.push({
          action: { type: 'togglePause', hex: b.hex },
          utility: M.unpauseUtility,
          reason: `unpause ${b.type} (wonder is done)`,
          key: `unpause:${b.id}`,
          once: true,
        });
      }
    }
    return out;
  }
  if (ctx.statusOf.get(unfinished.id) !== 'missingWorkers') return out;
  const assigned = assignWorkers(state, ctx.player, connectedBuildingIds(state, ctx.player));
  let staffed = 0;
  let pausedHere = 0;
  const pausable: { b: (typeof ctx.ownBuildings)[number]; value: number }[] = [];
  for (const b of ctx.ownBuildings) {
    staffed += assigned[b.id] ?? 0;
    if (b.paused) pausedHere += 1;
    const value = M.wonderPauseValue[b.type];
    if (b.type === 'wonder' || b.paused || value === undefined || workersNeeded(b) <= 0) continue;
    if ((assigned[b.id] ?? 0) <= 0) continue;
    pausable.push({ b, value });
  }
  if (pausedHere >= M.wonderMaxPaused) return out;
  const free = population(state, ctx.player) - staffed;
  if (free >= BUILDINGS.wonder.workers) return out;
  pausable.sort((a, b) => a.value - b.value || a.b.id - b.b.id);
  const first = pausable[0];
  if (first) {
    out.push({
      action: { type: 'togglePause', hex: first.b.hex },
      utility: M.pauseUtility,
      reason: `pause ${first.b.type} to staff the wonder`,
      key: `pause:${first.b.id}`,
      once: true,
    });
  }
  return out;
}
