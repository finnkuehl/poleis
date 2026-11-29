// Top bar in two parts (they share one row when there is room): status (menu, residents,
// workers, Overview; never wraps) and goods (one compact chip each: icon + amount, the change per
// turn small under it). All goods stay visible; the chips wrap onto more lines instead of
// scrolling. The whole goods area is ONE button that opens the Overview (the chips are too small
// to be touch targets). The bar publishes its real height as the CSS variable --bar-h-live,
// which everything below the bar uses.
import { GOOD_IDS, type Goods, type GoodId, type Stock } from '../data';
import { en } from '../i18n/en';
import { fill, formatGoodLabel, formatTurnOf } from '../i18n/format';
import type { WorkerSummary } from '../core/rules/economy';
import { goodIcon } from './art';
import { button, el } from './dom';
import { createMenuButton } from './gameMenu';

/** Goods that are always shown, even at 0. */
const ALWAYS_SHOWN: readonly GoodId[] = ['wood', 'stone'];
/** How long the explanation stays after tapping the residents or workers chip (ms). */
const LABEL_MS = 2000;

interface Chip {
  root: HTMLElement;
  amount: HTMLElement;
  delta: HTMLElement;
}

export function createResourceBar(
  root: HTMLElement,
  h: { onMenu?(): void; onOverview(): void },
): {
  update(
    stock: Stock,
    delta: Goods | null,
    people: { residents: number; housing: number },
    workers: WorkerSummary,
  ): void;
  /** Turn chip in the status row; shown only in short landscape (the disc hides its line there). */
  setTurn(turn: number, limit: number | null): void;
} {
  const bar = el('header', 'resource-bar');
  const rows = el('div', 'resource-bar__rows');
  const status = el('div', 'resource-bar__status');
  const turnChip = el('span', 'resource-bar__turn');
  // One button for the whole goods area: tapping it opens the Overview (per-good details there).
  const goods = el('button', 'resource-bar__goods');
  goods.type = 'button';
  goods.addEventListener('click', h.onOverview);
  const label = el('div', 'resource-bar__label');
  label.hidden = true;
  label.setAttribute('role', 'status');
  const residentsChip = el('button', 'resource-chip');
  residentsChip.type = 'button';
  const residentsIcon = el('span', 'resource-chip__icon', '\u{1F465}');
  residentsIcon.setAttribute('aria-hidden', 'true');
  const residentsAmount = el('span', 'resource-chip__amount');
  residentsChip.append(residentsIcon, residentsAmount);
  const workersChip = el('button', 'resource-chip');
  workersChip.type = 'button';
  const workersIcon = el('span', 'resource-chip__icon', '\u2692');
  workersIcon.setAttribute('aria-hidden', 'true');
  const workersAmount = el('span', 'resource-chip__amount');
  const workersFree = el('span', 'resource-chip__delta is-free');
  const workersMissing = el('span', 'resource-chip__delta is-missing');
  // Free and missing workers stack under each other, so the chip stays narrow on small phones.
  const workersStack = el('span', 'resource-chip__stack');
  workersStack.append(workersFree, workersMissing);
  workersChip.append(workersIcon, workersAmount, workersStack);
  // Icon-only Overview button (44 px square).
  const overviewBtn = button('resource-bar__overview', '\u{1F4CA}');
  overviewBtn.setAttribute('aria-label', en.economy.button);
  overviewBtn.addEventListener('click', h.onOverview);
  if (h.onMenu) status.appendChild(createMenuButton(h.onMenu));
  status.append(residentsChip, workersChip, overviewBtn, turnChip);

  const chips = new Map<GoodId, Chip>();
  let labelTimer: number | undefined;
  const showLabel = (text: string): void => {
    label.textContent = text;
    label.hidden = false;
    window.clearTimeout(labelTimer);
    labelTimer = window.setTimeout(() => {
      label.hidden = true;
    }, LABEL_MS);
  };

  for (const id of GOOD_IDS) {
    const chip = el('span', 'resource-chip resource-chip--good');
    const icon = el('span', 'resource-chip__icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.appendChild(goodIcon(id));
    const amount = el('span', 'resource-chip__amount');
    const delta = el('span', 'resource-chip__delta');
    const figures = el('span', 'resource-chip__figures');
    figures.append(amount, delta);
    chip.append(icon, figures);
    goods.appendChild(chip);
    chips.set(id, { root: chip, amount, delta });
  }
  residentsChip.addEventListener('click', () => showLabel(en.ui.residentsHousing));
  workersChip.addEventListener('click', () => showLabel(en.ui.workersLabel));
  rows.append(status, goods);
  bar.append(rows, label);
  root.appendChild(bar);

  // Publish the real height of the rows (without the safe area) for panels, toasts and banners.
  const publishHeight = (): void => {
    document.documentElement.style.setProperty('--bar-h-live', `${rows.offsetHeight}px`);
  };
  publishHeight();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(publishHeight).observe(rows);

  return {
    setTurn(turn, limit) {
      turnChip.textContent =
        limit === null ? fill(en.ui.turnShort, { turn }) : formatTurnOf(turn, limit);
    },
    update(stock, delta, people, workers) {
      residentsAmount.textContent = `${people.residents} / ${people.housing}`;
      residentsChip.setAttribute(
        'aria-label',
        `${en.ui.residentsHousing} ${people.residents} / ${people.housing}`,
      );
      workersAmount.textContent = String(workers.working);
      workersFree.textContent = workers.free > 0 ? `${workers.free} ${en.economy.freeShort}` : '';
      workersMissing.textContent =
        workers.missing > 0 ? `${workers.missing} ${en.economy.missingShort}` : '';
      workersChip.setAttribute(
        'aria-label',
        `${en.ui.workersLabel}: ${workers.working}, ${workers.free}, ${workers.missing}`,
      );
      for (const id of GOOD_IDS) {
        const chip = chips.get(id);
        if (!chip) continue;
        const d = delta?.[id] ?? 0;
        const amount = stock[id];
        chip.root.hidden = !(ALWAYS_SHOWN.includes(id) || amount > 0 || d !== 0);
        chip.amount.textContent = String(amount);
        chip.delta.textContent = d === 0 ? '' : d > 0 ? `+${d}` : `−${Math.abs(d)}`;
        chip.delta.className = `resource-chip__delta${d > 0 ? ' is-plus' : d < 0 ? ' is-minus' : ''}`;
        chip.root.classList.toggle('is-shrinking', d < 0);
        chip.root.setAttribute('aria-label', formatGoodLabel(id, amount, d));
      }
    },
  };
}
