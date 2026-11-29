// Order of the "Units" button and of the automatic next-unit selection (pure, UI side).

export interface CycleCandidate {
  id: number;
  /** A settler standing on a tile where a city can be founded right now. */
  onCitySpot: boolean;
  /** The player pressed "Skip" for this unit this turn. */
  skipped: boolean;
}

/**
 * Orders the units that still wait for an order (callers pass only those: they can act and have
 * no move order). Not skipped before skipped; inside each group settlers on a city spot first,
 * then everyone else by id. `exceptId` (the unit that is selected right now) goes to the very end
 * so the button moves on to a different unit.
 */
export function orderWaitingUnits(units: readonly CycleCandidate[], exceptId?: number): number[] {
  const rank = (u: CycleCandidate): number => (u.skipped ? 2 : 0) + (u.onCitySpot ? 0 : 1);
  const sorted = [...units].sort((a, b) => rank(a) - rank(b) || a.id - b.id);
  const ids = sorted.map((u) => u.id);
  if (exceptId === undefined) return ids;
  return [...ids.filter((id) => id !== exceptId), ...ids.filter((id) => id === exceptId)];
}
