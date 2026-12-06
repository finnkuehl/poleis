// Handover screen (hot-seat): an opaque cover above the whole game between two humans' turns, so
// the next person does not see the previous person's map. The turn starts only on a tap.
// Brand idea: settlers carried the hearth fire from city to city; the device is passed like it,
// so the flame color is the one accent (a thin line under the title and the seal's inner glow).
import type { GameState, PlayerId } from '../core/state';
import { brandLogo } from './brand';
import { button, el } from './dom';
import { handoverText } from './handoverText';
import { playerCssColor } from './playerColors';

export interface HandoverScreenOptions {
  /** The "Start turn" button was tapped (the screen has hidden itself). */
  onStart(): void;
}

export interface HandoverScreen {
  /** Covers the game for `player`'s turn. */
  show(state: GameState, player: PlayerId): void;
  hide(): void;
  isOpen(): boolean;
}

export function createHandoverScreen(
  root: HTMLElement,
  opts: HandoverScreenOptions,
): HandoverScreen {
  const screen = el('div', 'handover');
  screen.hidden = true;
  screen.setAttribute('role', 'dialog');
  screen.setAttribute('aria-modal', 'true');

  const seal = el('div', 'handover__seal');
  seal.appendChild(brandLogo('mark', 'dark', 'handover__mark'));
  const title = el('h2', 'handover__title');
  screen.setAttribute('aria-labelledby', (title.id = 'handover-title'));
  const turn = el('p', 'handover__turn');
  const hint = el('p', 'handover__hint');
  const start = button('btn btn--primary handover__start', '');
  const inner = el('div', 'handover__inner');
  inner.append(seal, title, turn, hint, start);
  screen.appendChild(inner);
  root.appendChild(screen);

  start.addEventListener('click', () => {
    hide();
    opts.onStart();
  });
  // The turn must be started on purpose: Escape does nothing.
  screen.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') e.stopPropagation();
  });

  function hide(): void {
    screen.hidden = true;
  }

  return {
    show(state, player) {
      const text = handoverText(state, player);
      const color = state.players.find((p) => p.id === player)?.color ?? 0;
      seal.style.setProperty('--seal-color', playerCssColor(color));
      title.textContent = text.title;
      turn.textContent = text.turn;
      hint.textContent = text.hint;
      start.textContent = text.start;
      screen.hidden = false;
      start.focus();
    },
    hide,
    isOpen: () => !screen.hidden,
  };
}
