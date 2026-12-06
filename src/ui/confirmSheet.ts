// Confirmation sheet: title, detail lines, Cancel and a confirm button.
import { en } from '../i18n/en';
import { button, el } from './dom';

export interface ConfirmOptions {
  title: string;
  lines: string[];
  confirmLabel: string;
  /** Danger style (wine) for destructive actions. */
  danger?: boolean;
  /** Hide the Cancel button (a plain notice with one OK button). */
  hideCancel?: boolean;
  /** A sticky sheet (e.g. the city-lost notice) is not closed by `hideUnlessSticky`. */
  sticky?: boolean;
  /** If set, the confirm button is disabled and this reason is shown. */
  disabledReason?: string;
  /**
   * Optional primary action next to a plain confirm (e.g. "Build + road"). When set, the confirm
   * button becomes secondary and this one the primary button.
   */
  alt?: { label: string; disabledReason?: string; onConfirm(): void };
  onConfirm(): void;
  onCancel(): void;
}

/** The sheet hides itself before calling `onConfirm` or `onCancel`. */
export function createConfirmSheet(root: HTMLElement): {
  show(o: ConfirmOptions): void;
  /** Hides the sheet via the cancel path (runs onCancel) if it is open. */
  cancel(): void;
  hide(): void;
  /** Hides the sheet unless the open one is sticky (a tap on the map must not hide it unseen). */
  hideUnlessSticky(): void;
  /** true while a sticky sheet (e.g. the city-lost notice) is open. */
  isStickyOpen(): boolean;
} {
  const sheet = el('section', 'sheet confirm-sheet');
  sheet.hidden = true;
  const title = el('h2', 'sheet__title');
  const lines = el('ul', 'confirm-sheet__lines');
  const reason = el('p', 'confirm-sheet__reason');
  const buttons = el('div', 'confirm-sheet__buttons');
  const cancelBtn = button('btn btn--secondary', en.ui.cancel);
  const confirmBtn = button('btn btn--primary', '');
  const altBtn = button('btn btn--primary confirm-sheet__alt', '');
  buttons.append(cancelBtn, confirmBtn, altBtn);
  sheet.append(title, lines, reason, buttons);
  root.appendChild(sheet);

  let current: ConfirmOptions | null = null;
  const hide = (): void => {
    sheet.hidden = true;
    current = null;
  };
  cancelBtn.addEventListener('click', () => {
    const c = current;
    hide();
    c?.onCancel();
  });
  confirmBtn.addEventListener('click', () => {
    const c = current;
    hide();
    c?.onConfirm();
  });
  altBtn.addEventListener('click', () => {
    const c = current;
    hide();
    c?.alt?.onConfirm();
  });
  const cancel = (): void => {
    const c = current;
    if (!c) return;
    hide();
    c.onCancel();
  };
  // Capture phase on window: the open sheet is topmost and consumes Escape,
  // so no other component reacts to the same key press.
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && current) {
        e.stopPropagation();
        cancel();
      }
    },
    true,
  );

  return {
    hideUnlessSticky() {
      if (!current?.sticky) hide();
    },
    show(o) {
      current = o;
      title.textContent = o.title;
      lines.replaceChildren(
        ...o.lines.map((line) => {
          const li = el('li', 'confirm-sheet__line', line);
          return li;
        }),
      );
      const reasonText = o.disabledReason ?? o.alt?.disabledReason ?? '';
      reason.textContent = reasonText;
      reason.hidden = !reasonText;
      cancelBtn.hidden = Boolean(o.hideCancel);
      confirmBtn.textContent = o.confirmLabel;
      confirmBtn.className = `btn ${o.alt ? 'btn--secondary' : o.danger ? 'btn--danger' : 'btn--primary'}`;
      confirmBtn.disabled = Boolean(o.disabledReason);
      altBtn.hidden = !o.alt;
      altBtn.textContent = o.alt?.label ?? '';
      altBtn.disabled = Boolean(o.alt?.disabledReason);
      sheet.hidden = false;
    },
    isStickyOpen: () => Boolean(current?.sticky),
    cancel,
    hide,
  };
}
