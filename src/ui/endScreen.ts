// End screen: victory or defeat, the reason, the final ranking, every civilization's points by
// source, and what to do next. The card closes with the logo and the brand line.
// A miniature stands on the top edge of the card: the winner's world in the winner's color on a
// victory, a greyed temple on a defeat.
import { en } from '../i18n/en';
import type { BuildingId } from '../data';
import type { GameState, PlayerId } from '../core/state';
import { buildingIcon } from './art';
import { brandLogo } from './brand';
import { button, el } from './dom';
import { endText } from './endText';
import { playerCssColor } from './playerColors';
import { scoreSplits, SCORE_SOURCES, type ScoreSplitView } from './scoreText';
import { scoreList } from './scoresSheet';

export interface EndScreenOptions {
  onNewGame(): void;
  onLookAtMap(): void;
}

export interface EndScreen {
  /** Shows the result of `state` from the point of view of `viewer` (default: the human, player 0). */
  show(state: GameState, viewer?: PlayerId): void;
  hide(): void;
}

/** Which miniature the end screen shows, in which player color, and whether it is greyed out. */
export interface EndFigure {
  building: BuildingId;
  /** Index into the player colors. */
  color: number;
  /** true = defeat: the quiet, greyed-out version. */
  muted: boolean;
}

/**
 * The miniature for a finished game: on a victory the wonder (won by the wonder) or the city
 * center (any other way) in the winner's color; on a defeat a greyed temple. null while the
 * game still runs.
 */
export function endFigure(state: GameState, viewer: PlayerId): EndFigure | null {
  const result = state.result;
  if (!result) return null;
  const colorOf = (id: PlayerId): number => state.players.find((p) => p.id === id)?.color ?? id;
  if (result.winner !== null && result.winner === viewer) {
    return {
      building: result.reason === 'wonder' ? 'wonder' : 'cityCenter',
      color: colorOf(result.winner),
      muted: false,
    };
  }
  return { building: 'temple', color: colorOf(viewer), muted: true };
}

/** The key under the bars: one swatch and name per source of points. */
function splitLegend(): HTMLElement {
  const legend = el('ul', 'split-legend');
  legend.setAttribute('aria-hidden', 'true'); // the same names are in every civilization's list
  for (const source of SCORE_SOURCES) {
    const item = el('li', 'split-legend__item', en.scores[source]);
    item.prepend(el('span', `split-legend__swatch is-${source}`));
    legend.appendChild(item);
  }
  return legend;
}

/**
 * One civilization: its name, total and a bar stacked by source. Tapping opens the numbers
 * (a native <details>, so it works with touch, keyboard and screen readers).
 */
function splitRow(split: ScoreSplitView): HTMLElement {
  const details = el('details', 'split');
  details.classList.toggle('is-viewer', split.isViewer);
  details.open = split.isViewer;
  const summary = el('summary', 'split__summary');
  const head = el('span', 'split__head');
  const dot = el('span', 'split__dot');
  dot.style.background = playerCssColor(split.color);
  head.append(
    dot,
    el('span', 'split__name', split.name),
    el('span', 'split__total', String(split.total)),
  );
  const bar = el('span', 'split__bar');
  bar.setAttribute('aria-hidden', 'true');
  bar.style.width = `${Math.max(split.share, 0.04) * 100}%`;
  for (const part of split.parts) {
    if (part.points <= 0) continue;
    const segment = el('span', `split__segment is-${part.source}`);
    segment.style.flexGrow = String(part.points);
    bar.appendChild(segment);
  }
  summary.append(head, bar);
  const numbers = el('dl', 'split__numbers');
  for (const part of split.parts) {
    const cell = el('div', 'split__cell');
    const label = el('dt', 'split__label', part.label);
    label.prepend(el('span', `split-legend__swatch is-${part.source}`));
    cell.append(label, el('dd', 'split__points', String(part.points)));
    numbers.appendChild(cell);
  }
  details.append(summary, numbers);
  return details;
}

export function createEndScreen(root: HTMLElement, opts: EndScreenOptions): EndScreen {
  const screen = el('section', 'end-screen');
  screen.hidden = true;
  screen.setAttribute('role', 'dialog');
  screen.setAttribute('aria-modal', 'true');
  const stage = el('div', 'end-screen__stage');
  const figure = el('div', 'end-screen__figure');
  figure.setAttribute('aria-hidden', 'true');
  const card = el('div', 'end-screen__card');
  const title = el('h2', 'end-screen__title');
  const reason = el('p', 'end-screen__reason');
  const rule = el('div', 'end-screen__rule meander');
  rule.setAttribute('aria-hidden', 'true');
  const ranking = el('div', 'end-screen__ranking');
  const splits = el('div', 'end-screen__splits');
  const sign = el('footer', 'end-screen__sign');
  sign.append(
    brandLogo('lockup-horizontal', 'light', 'end-screen__logo'),
    el('p', 'end-screen__motto', en.brandTagline),
  );
  const buttons = el('div', 'end-screen__buttons');
  const newBtn = button('btn btn--primary', en.endScreen.newGame);
  const mapBtn = button('btn btn--secondary', en.endScreen.lookAtMap);
  buttons.append(newBtn, mapBtn);
  card.append(
    title,
    reason,
    rule,
    el('h3', 'end-screen__subtitle', en.endScreen.rankingTitle),
    ranking,
    el('h3', 'end-screen__subtitle', en.endScreen.breakdownTitle),
    el('p', 'end-screen__hint', en.endScreen.breakdownHint),
    splitLegend(),
    splits,
    buttons,
    sign,
  );
  stage.append(figure, card);
  screen.appendChild(stage);
  root.appendChild(screen);

  const hide = (): void => {
    screen.hidden = true;
  };
  newBtn.addEventListener('click', () => {
    hide();
    opts.onNewGame();
  });
  mapBtn.addEventListener('click', () => {
    hide();
    opts.onLookAtMap();
  });

  return {
    show(state, viewer = 0) {
      const text = endText(state, viewer);
      const look = endFigure(state, viewer);
      if (!text || !look) return;
      const mood = text.victory ? 'is-victory' : 'is-defeat';
      stage.className = `end-screen__stage ${mood}`;
      figure.replaceChildren(buildingIcon(look.building, playerCssColor(look.color)));
      figure.classList.toggle('is-muted', look.muted);
      title.textContent = text.title;
      title.className = `end-screen__title ${mood}`;
      reason.textContent = text.reason;
      ranking.replaceChildren(scoreList(state, viewer));
      splits.replaceChildren(...scoreSplits(state, viewer).map(splitRow));
      screen.scrollTop = 0;
      screen.hidden = false;
      newBtn.focus();
    },
    hide,
  };
}
