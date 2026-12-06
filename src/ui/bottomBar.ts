// Bottom bar: Build, Undo and Units on the left, the End-turn disc on the right.
import { en } from '../i18n/en';
import { fill } from '../i18n/format';
import { button, el } from './dom';

export type BottomBarMode = 'idle' | 'build' | 'units';

export function createBottomBar(
  root: HTMLElement,
  h: {
    onBuild(): void;
    onUndo(): void;
    onUnits(): void;
    /** `tapTime` = the click's `timeStamp` (when the tap was made). */
    onEndTurn(tapTime: number): void;
    onWarnings(): void;
  },
): {
  setMode(m: BottomBarMode): void;
  /** Turn number in the disc; `limit` (or null) shows "Turn 19/120". */
  setTurn(n: number, limit?: number | null): void;
  /** Number on the warning badge next to the disc; 0 hides it. */
  setWarnings(count: number): void;
  setEnabled(enabled: boolean): void;
  /** Game over: Build, Undo and Units are disabled; End turn looks disabled but still reports taps. */
  setGameOver(over: boolean): void;
  /** Enables or disables only the Units button (e.g. no units yet). */
  setUnitsEnabled(enabled: boolean): void;
  /** Enables or disables only the Undo button (nothing to take back). */
  setUndoEnabled(enabled: boolean): void;
} {
  const bar = el('nav', 'bottom-bar');
  const actions = el('div', 'bottom-bar__actions');
  const buildBtn = button('bar-button', en.ui.build);
  const undoBtn = button('bar-button bar-button--undo', '');
  undoBtn.append(el('span', 'bar-button__icon', '\u21B6'), el('span', '', en.ui.undo));
  undoBtn.setAttribute('aria-label', en.ui.undoLabel);
  undoBtn.disabled = true;
  const unitsBtn = button('bar-button', en.ui.units);
  const endBtn = button('end-turn', '');
  const endLabel = el('span', 'end-turn__label', en.ui.endTurn);
  const endTurn = el('span', 'end-turn__turn');
  endBtn.append(endLabel, endTurn);
  // The warning badge sits above the disc; its tap area is 44 px, the visible coin is smaller.
  const endWrap = el('div', 'end-turn-wrap');
  const warnBtn = button('warn-badge', '');
  warnBtn.hidden = true;
  const warnCount = el('span', 'warn-badge__count');
  warnBtn.append(el('span', 'warn-badge__icon', '\u26A0'), warnCount);
  endWrap.append(warnBtn, endBtn);
  actions.append(buildBtn, undoBtn, unitsBtn);
  bar.append(actions, endWrap);
  root.appendChild(bar);

  buildBtn.addEventListener('click', h.onBuild);
  undoBtn.addEventListener('click', h.onUndo);
  unitsBtn.addEventListener('click', h.onUnits);
  endBtn.addEventListener('click', (e) => h.onEndTurn(e.timeStamp));
  warnBtn.addEventListener('click', h.onWarnings);

  let barEnabled = true;
  let unitsAllowed = true;
  let undoAllowed = false;
  let gameOver = false;
  let warningCount = 0;

  return {
    setMode(m) {
      buildBtn.classList.toggle('is-active', m === 'build');
      buildBtn.setAttribute('aria-pressed', String(m === 'build'));
      unitsBtn.classList.toggle('is-active', m === 'units');
      unitsBtn.setAttribute('aria-pressed', String(m === 'units'));
    },
    setTurn(n, limit = null) {
      endTurn.textContent =
        limit === null
          ? fill(en.ui.turnShort, { turn: n })
          : fill(en.ui.turnOfShort, { turn: n, limit });
      endTurn.classList.toggle('end-turn__turn--limit', limit !== null);
    },
    setWarnings(count) {
      warningCount = count;
      warnBtn.hidden = gameOver || count <= 0;
      warnCount.textContent = String(count);
      warnBtn.setAttribute('aria-label', fill(en.warnings.badgeLabel, { n: count }));
    },
    setEnabled(enabled) {
      buildBtn.disabled = !enabled;
      undoBtn.disabled = !enabled || gameOver || !undoAllowed;
      endBtn.disabled = !enabled;
      unitsBtn.disabled = !enabled || gameOver || !unitsAllowed;
      barEnabled = enabled;
    },
    setGameOver(over) {
      buildBtn.disabled = over;
      gameOver = over;
      warnBtn.hidden = over || warningCount <= 0;
      undoBtn.disabled = !barEnabled || over || !undoAllowed;
      unitsBtn.disabled = !barEnabled || over || !unitsAllowed;
      endBtn.classList.toggle('is-disabled', over);
      endBtn.setAttribute('aria-disabled', String(over));
    },
    setUndoEnabled(enabled) {
      undoAllowed = enabled;
      undoBtn.disabled = !barEnabled || gameOver || !enabled;
    },
    setUnitsEnabled(enabled) {
      unitsAllowed = enabled;
      unitsBtn.disabled = !barEnabled || gameOver || !enabled;
    },
  };
}
