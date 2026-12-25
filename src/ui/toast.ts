// Short message that fades in and out; one at a time.
import { gameConfig } from '../data';
import { el } from './dom';
import type { SummaryLine } from './turnSummary';

const TOAST_MS = 3000;

function linesMs(count: number): number {
  const { summaryBaseMs, summaryMsPerLine, summaryMaxMs } = gameConfig;
  return Math.min(summaryMaxMs, summaryBaseMs + summaryMsPerLine * Math.max(0, count - 1));
}

export function createToast(root: HTMLElement): {
  show(text: string, kind?: 'info' | 'error', ms?: number): void;
  /** Several lines in one dark box; only the bad news is marked red. */
  showLines(lines: readonly SummaryLine[], ms?: number): void;
  /** Hides the message right away (and forgets its text). */
  hide(): void;
} {
  const toast = el('div', 'toast');
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  root.appendChild(toast);
  let timer: number | undefined;
  function close(): void {
    window.clearTimeout(timer);
    toast.classList.remove('is-visible');
  }
  function open(className: string, ms: number): void {
    window.clearTimeout(timer);
    toast.className = `toast ${className} is-visible`;
    timer = window.setTimeout(close, ms);
  }
  // A tap closes the message; it takes pointer events only while visible (ui.css).
  toast.addEventListener('click', close);
  return {
    hide() {
      close();
      toast.textContent = '';
    },
    show(text, kind = 'info', ms = TOAST_MS) {
      toast.textContent = text;
      open(`toast--${kind}`, ms);
    },
    showLines(lines, ms = linesMs(lines.length)) {
      toast.replaceChildren(
        ...lines.map((l) => {
          const row = el('div', `toast__line${l.kind === 'error' ? ' toast__line--bad' : ''}`);
          row.textContent = l.text;
          return row;
        }),
      );
      open('toast--lines', ms);
    },
  };
}
