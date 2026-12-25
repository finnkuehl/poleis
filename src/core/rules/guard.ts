// Guard duty: a unit stays put until something happens (docs/GAME_DESIGN.md, section 7: guard).
// Orders, moves, attacks and hits end it where they happen (`delete unit.guard`).

import type { UnitId } from '../../data';
import type { Hex } from '../hex';
import type { GameState, PlayerId } from '../state';
import type { RuleError } from './errors';
import { enemiesInSight } from './orders';

/** A guard that stopped waiting because a new enemy came into its sight. */
export interface WokenGuard {
  unitId: number;
  unitType: UnitId;
  hex: Hex;
}

/** Puts an own unit on guard (ending its move order) or takes it off. Mutates. */
export function setGuard(
  state: GameState,
  player: PlayerId,
  unitId: number,
  on: boolean,
): RuleError | null {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || unit.owner !== player) return { code: 'notOwnUnit' };
  if (unit.aboard !== null) return { code: 'passengerCannotAct' };
  if (!on) {
    delete unit.guard;
    return null;
  }
  unit.guard = { seenEnemies: enemiesInSight(state, unit) };
  unit.order = null;
  // A settler on guard waits on purpose: it is not an idle settler.
  delete unit.idleTurns;
  return null;
}

/**
 * Start of the player's turn: guards with a new enemy in sight stop waiting. Mutates.
 * Returns them in ascending id order.
 */
export function wakeGuards(state: GameState, player: PlayerId): WokenGuard[] {
  const woken: WokenGuard[] = [];
  const guards = state.units
    .filter((u) => u.owner === player && u.guard)
    .sort((a, b) => a.id - b.id);
  for (const unit of guards) {
    const seen = unit.guard!.seenEnemies;
    if (!enemiesInSight(state, unit).some((id) => !seen.includes(id))) continue;
    delete unit.guard;
    woken.push({ unitId: unit.id, unitType: unit.type, hex: unit.hex });
  }
  return woken;
}
