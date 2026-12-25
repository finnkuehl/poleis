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
 * The units the "Army" button picks (ascending id): the given unit plus a cluster of own
 * soldiers, each within `armyPickRadius` of a picked unit and within `armyMaxSpread` of the
 * given one. Units that are capturing, on guard or guarding own city centers stay where they are.
 * A unit on a group order starts the cluster with its whole group, and then only soldiers
 * without any order join.
 */
export function armyAround(state: GameState, unitId: number): number[] {
  const center = state.units.find((u) => u.id === unitId);
  if (!center || !canJoinArmy(state, center.owner, unitId)) return [];
  const group = center.order?.group;
  const picked =
    group === undefined
      ? [center]
      : state.units.filter((u) => u.owner === center.owner && u.order?.group === group);
  const onCity = (u: Unit) =>
    state.cities.some((c) => c.owner === u.owner && hexEquals(c.center, u.hex));
  let waiting = state.units.filter(
    (u) =>
      !picked.includes(u) &&
      (group === undefined || !u.order) &&
      isSoldier(u) &&
      canJoinArmy(state, center.owner, u.id) &&
      !u.guard &&
      !onCity(u) &&
      distance(u.hex, center.hex) <= militaryConfig.armyMaxSpread,
  );
  // The list grows while it is walked: every picked unit pulls in its neighbours.
  for (let i = 0; i < picked.length; i++) {
    const near = (u: Unit) => distance(u.hex, picked[i].hex) <= militaryConfig.armyPickRadius;
    picked.push(...waiting.filter(near));
    waiting = waiting.filter((u) => !near(u));
  }
  return picked.map((u) => u.id).sort((a, b) => a - b);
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
