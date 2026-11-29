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
  const list = el('div', 'build-menu__list');
  sheet.append(header, list);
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
      list.replaceChildren();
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
      }
      const roads = el('div', 'build-menu__group');
      roads.appendChild(el('h3', 'build-menu__heading', en.ui.roadsHeading));
      roads.appendChild(roadEntry(stock));
      list.appendChild(roads);
      sheet.hidden = false;
      list.scrollTop = scrollTop;
    },
    close,
  };
}
