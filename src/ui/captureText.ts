// Texts and counting around capturing cities (pure, no DOM).
import { canStrike } from '../core/rules/combat';
import type { GameState, PlayerId } from '../core/state';
import type { UnitId } from '../data';
import { en } from '../i18n/en';
import { fill } from '../i18n/format';

/** Unit name as used inside a sentence. */
const inSentence = (unit: UnitId): string => en.units[unit].toLowerCase();

/** Ids of the player's units that can attack the target this turn. */
export function strikerIds(state: GameState, player: PlayerId, targetId: number): number[] {
  return state.units
    .filter((u) => u.owner === player && canStrike(state, u.id, targetId))
    .map((u) => u.id);
}

/** Toast for the attacker when a unit starts capturing. */
export function captureStartText(city: string, unit: UnitId): string {
  return fill(en.capture.started, { city, unit: inSentence(unit) });
}

/** Line in the unit panel of a capturing unit (`own` = it is the viewer's unit). */
export function capturePanelText(city: string, own: boolean): string {
  return fill(own ? en.capture.panelOwn : en.capture.panelEnemy, { city });
}

/** Added to the attack result: did the attack on the capturing `unit` stop the capture? */
export function captureAttackText(city: string, unit: UnitId, stopped: boolean): string {
  return fill(stopped ? en.capture.stopped : en.capture.continues, {
    city,
    unit: inSentence(unit),
  });
}

/** One own city that is being captured. */
export interface CaptureThreatInfo {
  civ: string;
  city: string;
  unit: UnitId;
  /** How many own units can attack the capturing unit this turn. */
  reach: number;
}

/** Title, lines and button of the defender's notice; `threats` must not be empty. */
export function captureNotice(threats: readonly CaptureThreatInfo[]): {
  title: string;
  lines: string[];
  goLabel: string;
} {
  const t = en.capture;
  const first = threats[0];
  const goLabel = fill(t.goTo, { city: first.city });
  if (threats.length === 1) {
    const reach =
      first.reach === 0
        ? t.reachNone
        : first.reach === 1
          ? t.reachOne
          : fill(t.reachMany, { n: first.reach });
    return {
      title: fill(t.noticeTitle, { civ: first.civ, city: first.city }),
      lines: [fill(t.noticeLine, { unit: inSentence(first.unit) }), reach],
      goLabel,
    };
  }
  return {
    title: fill(t.citiesTitle, { n: threats.length }),
    lines: threats.map((threat) => {
      const reach =
        threat.reach === 0
          ? t.cityReachNone
          : threat.reach === 1
            ? t.cityReachOne
            : fill(t.cityReachMany, { n: threat.reach });
      return fill(t.cityLine, { city: threat.city, unit: inSentence(threat.unit), reach });
    }),
    goLabel,
  };
}
