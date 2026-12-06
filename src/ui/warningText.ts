// Texts, icons and actions of the warning list (pure, no DOM, easy to test).
import type { Hex } from '../core/hex';
import type { BuildingId } from '../data';
import type { Warning } from '../core/rules/warnings';
import { cityName } from '../i18n/cityNames';
import { en } from '../i18n/en';
import { fill, formatTurns } from '../i18n/format';

/** Where a tapped warning leads. */
export type WarningAction =
  | { kind: 'build' }
  /** Go straight to placing this building in that city (falls back to the build menu / a note). */
  | { kind: 'place'; building: BuildingId; cityId: number }
  | { kind: 'overview' }
  | { kind: 'tile'; hex: Hex }
  /** Select this own unit. */
  | { kind: 'unit'; unitId: number };

/** One display line, e.g. "Argos is full – build a house". */
export function formatWarning(
  w: Warning,
  civ: (id: number) => string = () => '',
  /** The player has a working marketplace: the food warning points to it. */
  hasMarket = false,
): string {
  switch (w.kind) {
    case 'beingCaptured':
      return fill(en.warnings.beingCaptured, { civ: civ(w.by), city: cityName(w.nameIndex) });
    case 'settlerWaiting':
      return w.count === 1
        ? en.warnings.settlerWaitingOne
        : fill(en.warnings.settlerWaitingMany, { n: w.count });
    case 'cityFull':
      return fill(en.warnings.cityFull, { city: cityName(w.nameIndex) });
    case 'foodRunsOut':
      return (
        (w.turns <= 0
          ? en.warnings.foodRunsOutNow
          : fill(en.warnings.foodRunsOut, { turns: formatTurns(w.turns) })) +
        (hasMarket ? en.warnings.buyFoodHint : '')
      );
    case 'payRunsOut':
      return w.turns <= 0
        ? en.warnings.payRunsOutNow
        : fill(en.warnings.payRunsOut, { turns: formatTurns(w.turns) });
    case 'idleWorkers':
      if (w.paused > 0) {
        const head =
          w.count === 1 ? en.warnings.idleHeadOne : fill(en.warnings.idleHeadMany, { n: w.count });
        const paused =
          w.paused === 1 ? en.warnings.pausedOne : fill(en.warnings.pausedMany, { n: w.paused });
        return fill(en.warnings.idleWorkersPaused, { head, paused });
      }
      return w.count === 1
        ? en.warnings.idleWorkersOne
        : fill(en.warnings.idleWorkersMany, { n: w.count });
    case 'notConnected':
      return w.count === 1
        ? en.warnings.notConnectedOne
        : fill(en.warnings.notConnectedMany, { n: w.count });
    case 'missingInput': {
      const values = {
        building: en.buildings[w.building],
        good: en.goods[w.good].toLowerCase(),
        n: w.count - 1,
      };
      return fill(w.count > 1 ? en.warnings.missingInputMore : en.warnings.missingInput, values);
    }
  }
}

/** The place a warning opens: build menu, overview or the first affected tile. */
export function warningAction(w: Warning): WarningAction {
  switch (w.kind) {
    case 'beingCaptured':
      return { kind: 'tile', hex: w.hex };
    case 'settlerWaiting':
      return { kind: 'unit', unitId: w.unitId };
    case 'cityFull':
      return { kind: 'place', building: 'house', cityId: w.cityId };
    case 'idleWorkers':
      // Paused buildings could use the workers: switch them on in the overview.
      return w.paused > 0 ? { kind: 'overview' } : { kind: 'build' };
    case 'foodRunsOut':
      return { kind: 'build' };
    case 'notConnected':
      return { kind: 'tile', hex: w.hex };
    case 'payRunsOut':
    case 'missingInput':
      return { kind: 'overview' };
  }
}

/** Small symbol in front of a line. */
export function warningIcon(w: Warning): string {
  switch (w.kind) {
    case 'beingCaptured':
      return '\u{2694}';
    case 'settlerWaiting':
      return '\u{1F9ED}';
    case 'cityFull':
      return '\u{1F3E0}';
    case 'foodRunsOut':
      return '\u{1F33E}';
    case 'payRunsOut':
      return '\u{1FA99}';
    case 'idleWorkers':
      return '⚒';
    case 'notConnected':
      return '\u{1F6E4}';
    case 'missingInput':
      return '⚙';
  }
}
