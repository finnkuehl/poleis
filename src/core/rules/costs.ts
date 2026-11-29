// What a building costs a player right now.

import { BUILDINGS, GOOD_IDS, type BuildingId, type Goods } from '../../data';
import type { GameState, PlayerId } from '../state';

/**
 * The cost of placing one more building of `type`: the base cost plus, for types with
 * `costStepPerOwned`, one step for every building of that type the player owns right now.
 * (Captured buildings count for their new owner, demolished ones no longer count.)
 */
export function buildingCost(state: GameState, player: PlayerId, type: BuildingId): Goods {
  const def = BUILDINGS[type];
  const step = def.costStepPerOwned;
  if (!step) return def.cost;
  const owned = state.buildings.filter((b) => b.type === type && b.owner === player).length;
  if (owned === 0) return def.cost;
  const cost: Goods = {};
  for (const id of GOOD_IDS) {
    const amount = (def.cost[id] ?? 0) + (step[id] ?? 0) * owned;
    if (amount > 0) cost[id] = amount;
  }
  return cost;
}
