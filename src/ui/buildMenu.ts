// Build menu: bottom sheet with the buildings the player can build, grouped by category.
import {
  BUILDING_IDS,
  BUILDINGS,
  economyConfig,
  type BuildingCategory,
  type BuildingId,
  type CityLevel,
  type Goods,
  type Stock,
} from '../data';
import { canAfford, missingGoods } from '../core/rules/goods';
import type { PlacementStatus } from '../core/rules/placement';
import { en } from '../i18n/en';
import { fill, formatGoods, formatMissing, formatNoSpot, placementLine } from '../i18n/format';
import { costParts, levelReached, perTurnText, workersText } from './buildingText';
import { buildingIcon, goodText } from './art';
import { button, el } from './dom';

/** Menu order: what a beginner needs first. (The worker priority is set in core and unchanged.) */
export const CATEGORY_ORDER: readonly BuildingCategory[] = ['food', 'raw', 'processing', 'city'];

/** Per building: does the player have a spot for it? (Computed by the caller, the menu has no state.) */
/** A group counts as "at the top" when its top edge is within this many px of the list's top. */
const GROUP_TOP_TOLERANCE_PX = 8;
/** Slack (px) when deciding that the list is scrolled to its very end (sub-pixel rounding). */
const SCROLL_END_SLACK_PX = 2;

/**
 * Is a scrolling list scrolled to its very end? False when it does not overflow or has not been
 * scrolled at all (on a tall screen nothing can scroll, so nothing counts as "the end").
 */
export function isScrolledToEnd(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
): boolean {
  const overflows = scrollHeight > clientHeight + SCROLL_END_SLACK_PX;
  return (
    overflows && scrollTop > 0 && scrollTop + clientHeight >= scrollHeight - SCROLL_END_SLACK_PX
  );
}

/**
 * Which group is "current" while the list scrolls: the last group whose top edge has reached the
 * top of the list (or the last one when the list is scrolled to its end). Pure, so it is testable.
 * `tops` are the group tops relative to the list's top edge, in menu order.
 */
export function activeGroupIndex(
  tops: readonly number[],
  atEnd: boolean,
  tolerancePx = GROUP_TOP_TOLERANCE_PX,
): number {
  if (tops.length === 0) return 0;
  if (atEnd) return tops.length - 1;
  let active = 0;
  tops.forEach((t, i) => {
    if (t <= tolerancePx) active = i;
  });
  return active;
}

export type PlacementMap = Partial<Record<BuildingId, PlacementStatus>>;

/** Per building: what the next one costs this player (`buildingCost`); missing = the base cost. */
export type CostMap = Partial<Record<BuildingId, Goods>>;

export function createBuildMenu(
  root: HTMLElement,
  h: { onPick(id: BuildingId): void; onRoad(): void; onClose(): void },
): {
  open(
    stock: Stock,
    cityLevel: CityLevel,
    towers?: { used: number; max: number; hasRoom: boolean },
    placement?: PlacementMap,
    costs?: CostMap,
  ): void;
  close(): void;
} {
  const sheet = el('section', 'sheet build-menu');
  sheet.hidden = true;
  sheet.setAttribute('aria-label', en.ui.buildMenuTitle);
  const header = el('div', 'sheet__header');
  const title = el('h2', 'sheet__title', en.ui.buildMenuTitle);
  const closeBtn = button('icon-button', '✕');
  closeBtn.setAttribute('aria-label', en.ui.close);
  header.append(title, closeBtn);
  // Tab row: stays above the scrolling list; a tap scrolls the list to that group.
  const tabs = el('div', 'build-menu__tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', en.ui.buildTabsLabel);
  const list = el('div', 'build-menu__list');
  sheet.append(header, tabs, list);
  let groups: HTMLElement[] = [];
  let tabButtons: HTMLButtonElement[] = [];
  /** Tab the user just tapped; stays active until the user scrolls by hand. */
  let pinnedTab: number | null = null;

  /** Highlights the tab of the group at the top of the list. */
  function updateActiveTab(): void {
    if (groups.length === 0) return;
    const top = list.getBoundingClientRect().top;
    const tops = groups.map((g) => g.getBoundingClientRect().top - top);
    // "At the end" only counts when the list really overflows and was scrolled; on a tall screen
    // the last tab must not light up just because nothing can scroll.
    const atEnd = isScrolledToEnd(list.scrollTop, list.clientHeight, list.scrollHeight);
    const active = pinnedTab ?? activeGroupIndex(tops, atEnd);
    tabButtons.forEach((b, i) => {
      b.classList.toggle('is-active', i === active);
      b.setAttribute('aria-selected', i === active ? 'true' : 'false');
    });
    // Keep the active tab visible when the row itself scrolls sideways.
    const b = tabButtons[active];
    if (b) {
      const row = tabs.getBoundingClientRect();
      const r = b.getBoundingClientRect();
      if (r.left < row.left) tabs.scrollLeft -= row.left - r.left;
      else if (r.right > row.right) tabs.scrollLeft += r.right - row.right;
    }
  }
  list.addEventListener('scroll', updateActiveTab, { passive: true });
  const releasePin = (): void => {
    if (pinnedTab === null) return;
    pinnedTab = null;
    updateActiveTab();
  };
  // Hand scrolling (touch, wheel, keys) releases the tapped tab.
  list.addEventListener('touchstart', releasePin, { passive: true });
  list.addEventListener('wheel', releasePin, { passive: true });
  list.addEventListener('keydown', releasePin);
  root.appendChild(sheet);

  const close = (): void => {
    sheet.hidden = true;
  };
  closeBtn.addEventListener('click', () => {
    close();
    h.onClose();
  });
  // Capture phase on window: the open menu consumes Escape exclusively.
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !sheet.hidden) {
        e.stopPropagation();
        close();
        h.onClose();
      }
    },
    true,
  );

  /** A building the city level does not allow yet: muted, not pickable, says from which level. */
  function lockedEntry(id: BuildingId): HTMLButtonElement {
    const def = BUILDINGS[id];
    const item = button('build-item is-muted is-locked', '');
    item.disabled = true;
    const icon = el('span', 'build-item__icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.appendChild(buildingIcon(id));
    const body = el('span', 'build-item__body');
    body.appendChild(el('span', 'build-item__name', en.buildings[id]));
    body.appendChild(el('span', 'build-item__effect', perTurnText(id)));
    body.appendChild(el('span', 'build-item__where', placementLine(id)));
    body.appendChild(
      el('span', 'build-item__level', fill(en.ui.fromLevel, { level: en.levels[def.minLevel] })),
    );
    item.append(icon, body);
    return item;
  }

  function entry(
    id: BuildingId,
    stock: Stock,
    towers?: { used: number; max: number; hasRoom: boolean },
    spot?: PlacementStatus,
    costs?: CostMap,
  ): HTMLButtonElement {
    const def = BUILDINGS[id];
    const price = costs?.[id] ?? def.cost;
    const full = id === 'borderTower' && towers !== undefined && !towers.hasRoom;
    // A watchtower limit has its own line (and `full`); everything else blocks with a reason.
    const noSpot =
      spot !== undefined && !spot.ok && !(spot.reason === 'limit' && id === 'borderTower');
    const affordable = canAfford(stock, price) && !full && !noSpot;
    const item = button(`build-item${affordable ? '' : ' is-muted'}`, '');
    item.disabled = !affordable;
    const icon = el('span', 'build-item__icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.appendChild(buildingIcon(id));
    const body = el('span', 'build-item__body');
    body.appendChild(el('span', 'build-item__name', en.buildings[id]));
    body.appendChild(el('span', 'build-item__effect', perTurnText(id)));
    body.appendChild(el('span', 'build-item__where', placementLine(id)));

    const cost = el('span', 'build-item__cost');
    cost.appendChild(document.createTextNode(`${en.ui.cost}: `));
    costParts(price, stock).forEach((part, i) => {
      if (i > 0) cost.appendChild(document.createTextNode(', '));
      cost.appendChild(
        goodText(
          part.good,
          `${part.amount} ${en.goods[part.good]}`,
          `cost-part${part.missing ? ' is-missing' : ''}`,
        ),
      );
    });
    body.appendChild(cost);
    if (def.workers > 0)
      body.appendChild(el('span', 'build-item__workers', workersText(def.workers)));
    if (id === 'borderTower' && towers) {
      body.appendChild(
        el(
          'span',
          'build-item__level',
          fill(full ? en.ui.towerLimitReached : en.ui.towerCount, {
            used: towers.used,
            max: towers.max,
          }),
        ),
      );
    }
    if (noSpot && spot) {
      body.appendChild(el('span', 'build-item__missing', formatNoSpot(id, spot)));
    } else if (!full && !canAfford(stock, price)) {
      body.appendChild(
        el('span', 'build-item__missing', formatMissing(missingGoods(stock, price))),
      );
    }
    item.append(icon, body);
    item.addEventListener('click', () => h.onPick(id));
    return item;
  }

  /** The "Road" entry: starts the road flow (start tile, end tile); costs wood per tile. */
  function roadEntry(stock: Stock): HTMLButtonElement {
    const affordable = canAfford(stock, economyConfig.roadCost);
    const item = button(`build-item${affordable ? '' : ' is-muted'}`, '');
    item.disabled = !affordable;
    const icon = el('span', 'build-item__icon', '\u{1F6E4}\uFE0F');
    icon.setAttribute('aria-hidden', 'true');
    const body = el('span', 'build-item__body');
    body.appendChild(el('span', 'build-item__name', en.ui.road));
    body.appendChild(el('span', 'build-item__effect', en.ui.roadHint));
    body.appendChild(
      el(
        'span',
        'build-item__cost',
        `${en.ui.cost}: ${formatGoods(economyConfig.roadCost)} ${en.ui.perTile}`,
      ),
    );
    if (!affordable) {
      body.appendChild(
        el(
          'span',
          'build-item__missing',
          formatMissing(missingGoods(stock, economyConfig.roadCost)),
        ),
      );
    }
    item.append(icon, body);
    item.addEventListener('click', () => h.onRoad());
    return item;
  }

  return {
    open(stock, cityLevel, towers, placement, costs) {
      const scrollTop = list.scrollTop;
      pinnedTab = null;
      list.replaceChildren();
      groups = [];
      tabButtons = [];
      tabs.replaceChildren();
      const addTab = (key: BuildingCategory | 'roads', group: HTMLElement): void => {
        groups.push(group);
        const tab = button('build-menu__tab', en.ui.buildTabs[key]);
        tab.setAttribute('role', 'tab');
        tab.addEventListener('click', () => {
          const offset = group.getBoundingClientRect().top - list.getBoundingClientRect().top;
          pinnedTab = groups.indexOf(group);
          updateActiveTab();
          list.scrollTo({ top: list.scrollTop + offset, behavior: 'smooth' });
        });
        tabButtons.push(tab);
        tabs.appendChild(tab);
      };
      for (const category of CATEGORY_ORDER) {
        const ids = BUILDING_IDS.filter(
          (id) => BUILDINGS[id].category === category && BUILDINGS[id].playerCanBuild,
        );
        if (ids.length === 0) continue;
        const group = el('div', 'build-menu__group');
        group.appendChild(el('h3', 'build-menu__heading', en.categories[category]));
        for (const id of ids) {
          group.appendChild(
            levelReached(cityLevel, BUILDINGS[id].minLevel)
              ? entry(id, stock, towers, placement?.[id], costs)
              : lockedEntry(id),
          );
        }
        list.appendChild(group);
        addTab(category, group);
      }
      const roads = el('div', 'build-menu__group');
      roads.appendChild(el('h3', 'build-menu__heading', en.ui.roadsHeading));
      roads.appendChild(roadEntry(stock));
      list.appendChild(roads);
      addTab('roads', roads);
      sheet.hidden = false;
      list.scrollTop = scrollTop;
      updateActiveTab();
    },
    close,
  };
}
