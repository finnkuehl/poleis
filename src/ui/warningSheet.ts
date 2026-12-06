// Warning list sheet: one row per problem (icon + text); a tap runs the row's action.
import type { Warning } from '../core/rules/warnings';
import { en } from '../i18n/en';
import { button, el } from './dom';
import { formatWarning, warningIcon } from './warningText';

export function createWarningSheet(
  root: HTMLElement,
  h: {
    onPick(w: Warning): void;
    civName?(id: number): string;
    /** true = the player has a working marketplace (the food warning mentions buying). */
    hasMarket?(): boolean;
  },
): {
  /** Shows the sheet with these warnings (also used to refresh an open sheet). */
  open(list: readonly Warning[]): void;
  close(): void;
  isOpen(): boolean;
} {
  const sheet = el('section', 'sheet warning-sheet');
  sheet.hidden = true;
  sheet.setAttribute('aria-label', en.warnings.title);
  const header = el('div', 'sheet__header');
  const closeBtn = button('icon-button', '✕');
  closeBtn.setAttribute('aria-label', en.ui.close);
  header.append(el('h2', 'sheet__title', en.warnings.title), closeBtn);
  const list = el('ul', 'warning-list');
  sheet.append(header, list);
  root.appendChild(sheet);

  const close = (): void => {
    sheet.hidden = true;
  };
  closeBtn.addEventListener('click', close);
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !sheet.hidden) {
        e.stopPropagation();
        close();
      }
    },
    true,
  );

  return {
    open(warnings) {
      list.replaceChildren(
        ...warnings.map((w) => {
          const item = el('li', 'warning-list__item');
          const row = button(
            w.kind === 'beingCaptured' ? 'warning-row warning-row--urgent' : 'warning-row',
            '',
          );
          const icon = el('span', 'warning-row__icon', warningIcon(w));
          icon.setAttribute('aria-hidden', 'true');
          row.append(
            icon,
            el('span', 'warning-row__text', formatWarning(w, h.civName, h.hasMarket?.() ?? false)),
          );
          row.addEventListener('click', () => {
            close();
            h.onPick(w);
          });
          item.appendChild(row);
          return item;
        }),
      );
      sheet.hidden = false;
    },
    close,
    isOpen: () => !sheet.hidden,
  };
}
