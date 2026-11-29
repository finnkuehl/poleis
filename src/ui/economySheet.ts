// Economy overview: workers, goods per turn and one row per building type with on/off buttons.
import type { BuildingId } from '../data';
import type { BuildingRow, EconomyOverview, GoodFlow } from '../core/rules/economy';
import { en } from '../i18n/en';
import {
  fill,
  formatCrew,
  formatNet,
  formatOnCount,
  formatProblems,
  formatRowFlow,
  formatRunsOut,
  formatWorkerLine,
} from '../i18n/format';
import { buildingIcon, goodIcon } from './art';
import { button, el } from './dom';

const GROUP_ORDER = ['food', 'raw', 'processing', 'city'] as const;

function goodChip(flow: GoodFlow): HTMLElement {
  const item = el('li', 'economy__good');
  const icon = el('span', 'economy__icon');
  icon.setAttribute('aria-hidden', 'true');
  icon.appendChild(goodIcon(flow.good));
  item.setAttribute('aria-label', `${en.goods[flow.good]} ${flow.stock} ${formatNet(flow.net)}`);
  item.append(
    icon,
    el('span', 'economy__stock', String(flow.stock)),
    el(
      'span',
      `economy__net${flow.net > 0 ? ' is-plus' : flow.net < 0 ? ' is-minus' : ''}`,
      formatNet(flow.net),
    ),
  );
  return item;
}

function typeRow(row: BuildingRow, onAdjust: (b: BuildingId, delta: 1 | -1) => void): HTMLElement {
  const item = el('li', 'economy__type');
  const icon = el('span', 'economy__type-icon');
  icon.setAttribute('aria-hidden', 'true');
  icon.appendChild(buildingIcon(row.type));
  const name = en.buildings[row.type];
  item.append(icon, el('span', 'economy__type-name', `${name} \u00D7${row.count}`));
  const subParts: string[] = [];
  if (row.workersNeeded > 0 || row.problems.missingWorkers > 0)
    subParts.push(formatCrew(row.workersAssigned, row.workersNeeded));
  const flow = formatRowFlow(row);
  if (flow) subParts.push(flow);
  item.appendChild(el('span', 'economy__type-sub', subParts.join(' \u00B7 ')));
  if (row.canPause || row.canWake) {
    const stepper = el('div', 'economy__stepper');
    const minus = button('economy__step', '\u2212');
    minus.disabled = !row.canPause;
    minus.setAttribute('aria-label', fill(en.economy.pauseOne, { building: name }));
    minus.addEventListener('click', () => onAdjust(row.type, -1));
    const plus = button('economy__step', '+');
    plus.disabled = !row.canWake;
    plus.setAttribute('aria-label', fill(en.economy.wakeOne, { building: name }));
    plus.addEventListener('click', () => onAdjust(row.type, 1));
    stepper.append(minus, el('span', 'economy__on', formatOnCount(row.active, row.count)), plus);
    item.appendChild(stepper);
  }
  const problems = formatProblems(row.problems);
  if (problems) item.appendChild(el('p', 'economy__type-warn', problems));
  return item;
}

export function createEconomySheet(
  root: HTMLElement,
  handlers: { onAdjust?: (building: BuildingId, delta: 1 | -1) => void } = {},
): {
  open(o: EconomyOverview): void;
  close(): void;
  isOpen(): boolean;
} {
  const sheet = el('section', 'sheet economy-sheet');
  sheet.hidden = true;
  sheet.setAttribute('aria-label', en.economy.title);
  const header = el('div', 'sheet__header');
  const closeBtn = button('icon-button', '\u2715');
  closeBtn.setAttribute('aria-label', en.ui.close);
  header.append(el('h2', 'sheet__title', en.economy.title), closeBtn);
  const workers = el('p', 'economy__workers');
  const goodsHead = el('h3', 'economy__group', en.economy.goodsTitle);
  const goodsList = el('ul', 'economy__goods');
  const warnings = el('div', 'economy__warnings');
  const groups = el('div', 'economy__groups');
  const content = el('div', 'economy__content');
  content.append(workers, goodsHead, goodsList, warnings, groups);
  sheet.append(header, content);
  root.appendChild(sheet);

  const close = (): void => {
    sheet.hidden = true;
  };
  closeBtn.addEventListener('click', close);
  // Capture phase on window: the open sheet consumes Escape exclusively.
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
    open(o) {
      workers.textContent = formatWorkerLine(o.workers);
      workers.classList.toggle('has-missing', o.workers.missing > 0);
      goodsList.replaceChildren(...o.goods.map(goodChip));
      goodsHead.hidden = o.goods.length === 0;
      warnings.replaceChildren(
        ...o.goods
          .filter((f) => f.turnsLeft !== null)
          .map((f) =>
            el(
              'p',
              'economy__good-warn',
              `${en.goods[f.good]}: ${formatRunsOut(f.turnsLeft ?? 0)}`,
            ),
          ),
      );
      const onAdjust = (b: BuildingId, d: 1 | -1): void => handlers.onAdjust?.(b, d);
      const nodes: HTMLElement[] = [];
      for (const cat of GROUP_ORDER) {
        const rows = o.buildings.filter((r) => r.category === cat);
        if (rows.length === 0) continue;
        const list = el('ul', 'economy__list');
        list.append(...rows.map((r) => typeRow(r, onAdjust)));
        nodes.push(el('h3', 'economy__group', en.economy.groups[cat]), list);
      }
      if (nodes.length === 0 && o.goods.length === 0)
        nodes.push(el('p', 'economy__line', en.economy.nothing));
      groups.replaceChildren(...nodes);
      sheet.hidden = false;
    },
    close,
    isOpen: () => !sheet.hidden,
  };
}
