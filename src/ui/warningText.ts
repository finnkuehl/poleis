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
  /** Go straight to placing this building (falls back to the build menu if it cannot be placed). */
  | { kind: 'place'; building: BuildingId }
  | { kind: 'overview' }
  | { kind: 'tile'; hex: Hex };

/** One display line, e.g. "Argos is full – build a house". */
export function formatWarning(w: Warning): string {
  switch (w.kind) {
    case 'cityFull':
      return fill(en.warnings.cityFull, { city: cityName(w.nameIndex) });
    case 'foodRunsOut':
      return w.turns <= 0
        ? en.warnings.foodRunsOutNow
        : fill(en.warnings.foodRunsOut, { turns: formatTurns(w.turns) });
    case 'payRunsOut':
      return w.turns <= 0
        ? en.warnings.payRunsOutNow
        : fill(en.warnings.payRunsOut, { turns: formatTurns(w.turns) });
    case 'idleWorkers':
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
    case 'cityFull':
      return { kind: 'place', building: 'house' };
    case 'idleWorkers':
      return { kind: 'build' };
    case 'notConnected':
      return { kind: 'tile', hex: w.hex };
    case 'foodRunsOut':
    case 'payRunsOut':
    case 'missingInput':
      return { kind: 'overview' };
  }
}

/** Small symbol in front of a line. */
export function warningIcon(w: Warning): string {
  switch (w.kind) {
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
