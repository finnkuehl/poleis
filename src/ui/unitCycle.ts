// Order of the "Units" button and of the automatic next-unit selection (pure, UI side).

export interface CycleCandidate {
  id: number;
  /** A settler standing on a tile where a city can be founded right now. */
  onCitySpot: boolean;
  /** The player pressed "Skip" for this unit this turn. */
  skipped: boolean;
  /** The unit can attack, this turn, a unit that is capturing one of the player's cities. */
  canSaveCity: boolean;
}

/** `ids` starting right after `current` (wrapping, `current` last); unchanged if it is not in there. */
function rotateAfter(ids: number[], current: number | undefined): number[] {
  const at = current === undefined ? -1 : ids.indexOf(current);
  return at < 0 ? ids : [...ids.slice(at + 1), ...ids.slice(0, at + 1)];
}

/**
 * Orders the units that still wait for an order (callers pass only those: they can act and have
 * no move order). Ranked list: not skipped before skipped. Among the not skipped, units that can
 * save a city come first; then (in both groups) settlers on a city spot, then everyone else by
 * id. `currentId` (the selected unit) makes the list continue AFTER that unit in this list
 * (wrapping), so repeated presses visit every unit.
 */
export function orderWaitingUnits(units: readonly CycleCandidate[], currentId?: number): number[] {
  const ranked = (skipped: boolean): number[] =>
    units
      .filter((u) => u.skipped === skipped)
      .sort(
        (a, b) =>
          (skipped ? 0 : Number(b.canSaveCity) - Number(a.canSaveCity)) ||
          Number(b.onCitySpot) - Number(a.onCitySpot) ||
          a.id - b.id,
      )
      .map((u) => u.id);
  return rotateAfter([...ranked(false), ...ranked(true)], currentId);
}
