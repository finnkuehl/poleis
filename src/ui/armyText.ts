// Pure helpers for armies (group orders): panel texts, the message after an order and which
// order lines the map draws (no DOM).
import { distance } from '../core/hex';
import type { GroupOutcome, OrderOutcome } from '../core/rules/orders';
import type { Unit } from '../core/state';
import { UNIT_IDS, type UnitId } from '../data';
import { en } from '../i18n/en';
import { fill, formatTurns } from '../i18n/format';

/** "Army · 8 units" */
export function armyTitle(n: number): string {
  return fill(n === 1 ? en.army.titleOne : en.army.title, { n });
}

/** The types of an army with their counts, most numerous first. */
export function armyCounts(types: readonly UnitId[]): { type: UnitId; n: number }[] {
  return UNIT_IDS.map((type) => ({ type, n: types.filter((t) => t === type).length }))
    .filter((c) => c.n > 0)
    .sort((a, b) => b.n - a.n);
}

/** "3 hoplites, 2 spearmen, 1 horseman" */
export function armyComposition(types: readonly UnitId[]): string {
  return armyCounts(types)
    .map(({ type, n }) => `${n} ${(n === 1 ? en.units : en.unitsPlural)[type].toLowerCase()}`)
    .join(', ');
}

/** Why this unit cannot be added to an army (only for units that `canJoinArmy` refuses). */
export function cannotJoinText(unit: Unit): string {
  if (unit.aboard !== null) return en.errors.passengerCannotAct;
  if (unit.capturing !== null) return en.army.capturingStays;
  return en.errors.landUnitsOnly;
}

const STOPPED: Record<Exclude<OrderOutcome, 'underway' | 'arrived'>, string> = {
  enemySpotted: en.army.stoppedEnemy,
  blocked: en.army.stoppedBlocked,
  underFire: en.army.stoppedUnderFire,
  fireAhead: en.army.stoppedFireAhead,
};

/**
 * The message after a group order (null = nothing to say). `turns`/`guess`: the longest way still
 * to go (0 = nobody has an order any more); `attackTarget`: the player sent the army at an enemy
 * unit, tower or city.
 */
export function groupOrderMessage(
  group: GroupOutcome,
  info: { turns: number; guess: boolean; attackTarget: boolean },
): { text: string; kind: 'info' | 'error' } | null {
  const lines: string[] = [];
  let kind: 'info' | 'error' = 'info';
  const n = group.ordered.length;
  if (group.outcome === 'underway' && info.turns === 0) {
    // Not everybody arrived, but nobody marches on: the rest found the way blocked.
    lines.push(en.army.stoppedBlocked);
    kind = 'error';
  } else if (group.outcome === 'underway') {
    const template = info.guess ? en.army.onTheWayGuess : en.army.onTheWay;
    lines.push(fill(template, { n, turns: formatTurns(info.turns) }));
  } else if (group.outcome === 'arrived') {
    if (info.attackTarget) lines.push(en.army.inPosition);
  } else {
    lines.push(STOPPED[group.outcome]);
    kind = 'error';
  }
  const out = group.leftOut.length;
  if (out > 0) lines.push(fill(out === 1 ? en.army.leftOutOne : en.army.leftOut, { n: out }));
  return lines.length > 0 ? { text: lines.join('\n'), kind } : null;
}

export interface OrderLineChoice {
  /** Units of this line, the one to draw first (the next ones in case it has no route). */
  unitIds: number[];
  active: boolean;
}

/**
 * One order line per single unit and per group: a group shows the way of the member nearest to
 * its destination. A line is active if one of its units is selected, or if the army being
 * picked is exactly this group. `units`: the viewer's own units.
 */
export function orderLineChoices(
  units: readonly Unit[],
  selectedId: number | null,
  army: readonly number[] | null,
): OrderLineChoice[] {
  const lines = new Map<string, Unit[]>();
  for (const u of units) {
    if (!u.order) continue;
    const key = u.order.group === undefined ? `u${u.id}` : `g${u.order.group}`;
    lines.set(key, [...(lines.get(key) ?? []), u]);
  }
  const left = (u: Unit) => distance(u.hex, u.order!.to);
  return [...lines.values()].map((members) => {
    const ids = [...members].sort((a, b) => left(a) - left(b) || a.id - b.id).map((u) => u.id);
    const isArmy =
      army !== null &&
      members[0].order!.group !== undefined &&
      army.length === ids.length &&
      ids.every((id) => army.includes(id));
    return { unitIds: ids, active: isArmy || (selectedId !== null && ids.includes(selectedId)) };
  });
}
