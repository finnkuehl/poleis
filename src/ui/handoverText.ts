// Texts of the handover screen between two humans' turns (pure, no DOM).
import type { GameState, PlayerId } from '../core/state';
import { en } from '../i18n/en';
import { fill } from '../i18n/format';
import { civName } from './scoreText';

export interface HandoverText {
  title: string;
  /** "Turn 5 of 120" while the points victory is on, else "Turn 5". */
  turn: string;
  hint: string;
  start: string;
}

export function handoverText(state: GameState, player: PlayerId): HandoverText {
  const name = civName(state, player);
  const limit = state.settings.victory.points ? state.settings.turnLimit : null;
  return {
    title: fill(en.handover.title, { name }),
    turn:
      limit === null
        ? fill(en.handover.turn, { turn: state.turn })
        : fill(en.handover.turnOf, { turn: state.turn, limit }),
    hint: fill(en.handover.hint, { name }),
    start: en.handover.start,
  };
}
