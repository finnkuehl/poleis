// Armies: which units march together, and the preview of their routes
// (docs/GAME_DESIGN.md, section 7: armies).

import { militaryConfig, UNITS } from '../../data';
import { distance, hexEquals, type Hex } from '../hex';
import type { GameState, PlayerId, Unit } from '../state';
import { isShip } from './movement';
import { planGroup, type OrderPlan } from './orders';

/** A land unit that fights: not a scout (and settlers have no attack). */
function isSoldier(unit: Unit): boolean {
  return !isShip(unit) && unit.type !== 'scout' && UNITS[unit.type].attack > 0;
}

/** Can the unit be added to an army by hand? */
export function canJoinArmy(state: GameState, player: PlayerId, unitId: number): boolean {
  const unit = state.units.find((u) => u.id === unitId);
  return (
    unit !== undefined &&
    unit.owner === player &&
    !isShip(unit) &&
    unit.aboard === null &&
    unit.capturing === null
  );
}

/**
 * The units the "Army" button picks (ascending id): the given unit plus the own soldiers near
 * it. Units that are capturing and the guards on own city centers stay where they are.
 */
export function armyAround(state: GameState, unitId: number): number[] {
  const center = state.units.find((u) => u.id === unitId);
  if (!center || !canJoinArmy(state, center.owner, unitId)) return [];
  const guards = (u: Unit) =>
    state.cities.some((c) => c.owner === u.owner && hexEquals(c.center, u.hex));
  return state.units
    .filter(
      (u) =>
        u.id === unitId ||
        (isSoldier(u) &&
          canJoinArmy(state, center.owner, u.id) &&
          !guards(u) &&
          distance(u.hex, center.hex) <= militaryConfig.armyPickRadius),
    )
    .map((u) => u.id)
    .sort((a, b) => a - b);
}

/**
 * The routes these units would take to `to` as a group, at the pace of the slowest. Units
 * without a way (and ships, passengers or unknown ids) are left out.
 */
export function armyPlans(
  state: GameState,
  unitIds: readonly number[],
  to: Hex,
): { unitId: number; plan: OrderPlan }[] {
  const units = state.units.filter(
    (u) => unitIds.includes(u.id) && !isShip(u) && u.aboard === null,
  );
  return planGroup(state, units, to).plans.map((p) => ({ unitId: p.unit.id, plan: p.plan }));
}
