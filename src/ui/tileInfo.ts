// Info panel for a tapped tile: terrain, building or road (bottom sheet on phones, card on desktop).
import { axialToOffset, type Hex } from '../core/hex';
import type { AdvanceCheck } from '../core/rules/advance';
import type { CityStats } from '../core/rules/population';
import type { BuildingStatus } from '../core/rules/production';
import {
  BUILDING_IDS,
  BUILDINGS,
  GOOD_IDS,
  UNITS,
  economyConfig,
  type BuildingId,
  type CityLevel,
  type GoodId,
  type Goods,
  type Stock,
  type TrainingBuildingId,
  type UnitId,
} from '../data';
import type { Unit } from '../core/state';
import { TERRAIN, type TerrainId } from '../data/terrain';
import { en } from '../i18n/en';
import {
  fill,
  formatAdvanceTo,
  formatDrachmas,
  formatGoods,
  formatMissing,
  formatResidents,
  formatStatus,
  formatTileGain,
} from '../i18n/format';
import { theme } from '../render/theme';
import { costWithRoad, type BuildOption } from './buildOptions';
import { canAfford } from '../core/rules/goods';
import { canPause, costParts, healthText, perTurnText, statusTone } from './buildingText';
import {
  advanceBlockReason,
  advanceRows,
  landGainText,
  growthState,
  growthText,
  needText,
  tradeRows,
} from './cityText';
import { buildingIcon, goodIcon, goodText, ownerColor, unitIcon } from './art';
import { button, el } from './dom';
import { capturePanelText } from './captureText';
import {
  aboardText,
  cargoText,
  type AboardState,
  onTheWayText,
  trainBusyText,
  unitStatLine,
  ownUnitStatLine,
  unitStatus,
  unitStatusText,
  upkeepText,
  type TrainOption,
} from './unitText';

export interface InfoRow {
  label: string;
  value: string;
}

/** "no", "yes" or "only mine, quarry": derived from the buildings the player may build. */
function buildableText(terrain: TerrainId): string {
  const t = en.tileInfo;
  if (TERRAIN[terrain].buildable) return t.yes;
  const names = BUILDING_IDS.filter(
    (id) =>
      BUILDINGS[id].playerCanBuild && BUILDINGS[id].placement.some((o) => o.on.includes(terrain)),
  )
    .map((id) => en.buildings[id].toLowerCase())
    .sort();
  return names.length === 0 ? t.no : fill(t.only, { list: names.join(', ') });
}

/** Rows of the info panel for a terrain (pure function, no DOM). */
export function tileInfoRows(terrain: TerrainId): InfoRow[] {
  const def = TERRAIN[terrain];
  const t = en.tileInfo;
  let movement: string;
  if (def.moveCost !== null) movement = def.moveCost.toLocaleString('en-US');
  else movement = def.isWater ? t.shipsOnly : t.impassable;
  const defense = def.defenseBonus !== null ? `×${def.defenseBonus.toLocaleString('en-US')}` : '–';
  return [
    { label: t.movement, value: movement },
    { label: t.defense, value: defense },
    { label: t.buildable, value: buildableText(terrain) },
  ];
}

function cssColor(n: number): string {
  return `#${n.toString(16).padStart(6, '0')}`;
}

export interface BuildingInfo {
  hex: Hex;
  terrain: TerrainId;
  type: BuildingId;
  status: BuildingStatus;
  workers: { assigned: number; needed: number };
  /** Watchtowers: current and maximum health, shown as a line. */
  health?: { hp: number; max: number };
  /** If set, a Demolish button is shown. */
  onDemolish?: () => void;
  /** The building is paused by the player (used for the button label). */
  paused?: boolean;
  /** If set (and the building has workers), a Pause / Resume button is shown. */
  onTogglePause?: () => void;
  /** Marketplace only: the list of tradable goods. */
  trade?: TradeInfo;
  /** Barracks only: the units that can be trained. */
  train?: TrainInfo;
  /** Not connected: a button that builds the cheapest road to the network. */
  connect?: { cost: Goods; ok: boolean; reason?: string; onConnect(): void };
}

export interface TrainInfo {
  options: TrainOption[];
  /** Unit already ordered this turn (one order per barracks): the list is disabled. */
  pending: UnitId | null;
  /** Which building trains (its name is shown while it is busy). */
  building: TrainingBuildingId;
  onTrain(id: UnitId): void;
}

export interface UnitInfo {
  hex: Hex;
  terrain: TerrainId;
  unit: Unit;
  /** false = a foreign unit: tagged "Enemy", no moves or hint. */
  own: boolean;
  /** Own units: is there an attack target in reach (for the status line)? */
  hasTargets?: boolean;
  /** Name of the city this unit is capturing (own unit, or an enemy on an own city). */
  capturing?: string;
  /** Own selected unit with attack labels on the map: the one-line legend of those labels. */
  legend?: string;
  /**
   * Own units walking on a move order: `turns` = estimated turns until arrival (null = unknown),
   * `onStop` cancels the order (`army`: of the whole group, "Stop army"). Shown instead of the
   * usual status, plus the stop button.
   */
  order?: { turns: number | null; guess?: boolean; army?: boolean; onStop(): void } | null;
  /** Own land units with others around: the "Army · n" button. */
  army?: { count: number; onArmy(): void };
  /** Own units: "Guard" / "End guard" (`on` = the unit is on guard now). */
  guard?: { on: boolean; onToggle(): void };
  /** An own unit standing on an own building: the header icon button shows its panel. */
  openBuilding?: { type: BuildingId; name: string; onOpen(): void };
  /** Settlers only: the "Found city here" button. */
  found?: { ok: boolean; reason?: string; onFound(): void };
  /** Own transport ships: the passengers (each a button that selects it). */
  cargo?: { capacity: number; passengers: Unit[]; onSelect(id: number): void };
  /** A passenger: can it land (a free shore tile)? `onShip` selects its ship again. */
  aboard?: { state: AboardState; onShip(): void };
}

export interface ArmyInfo {
  /** "Army · 8 units" */
  title: string;
  /** "3 hoplites, 2 spearmen" */
  composition: string;
  /** The most numerous type, shown in the header. */
  unit: UnitId;
}

export interface TradeInfo {
  /** false = the marketplace is not connected or staffed: buttons are disabled and a hint is shown. */
  enabled: boolean;
  stock: Stock;
  /** Net change per turn of each good (the Overview's numbers): shrinking goods are always listed. */
  nets: Goods;
  /** `lots` = how many lots at once (1 = a single tap, `bulkLots` = the bulk button). */
  onSell(good: GoodId, lots: number): void;
  onBuy(good: GoodId, lots: number): void;
}

export interface CityInfo {
  hex: Hex;
  terrain: TerrainId;
  /** The city's name (from i18n/cityNames). */
  name: string;
  level: CityLevel;
  /** The "Train settler" list (the city center trains settlers). */
  train?: TrainInfo;
  stats: CityStats;
  check: AdvanceCheck;
  /** Free tiles the next level would claim (shown as a land line when there is a next level). */
  landGain?: number;
  /** Goods in stock (to tell whether the city is hungry and which needs are covered). */
  stock: Stock;
  /** If set, the Advance button is shown (enabled when `check.canAdvance`). */
  onAdvance?: () => void;
}

export interface RoadInfo {
  hex: Hex;
  terrain: TerrainId;
  onDemolish(): void;
}

/** Extras of the terrain panel: build list, road start and a short note. */
export interface TerrainExtra {
  /** "Build here" list; one tap on an affordable entry calls `onBuild`. */
  build?: {
    options: BuildOption[];
    stock: Stock;
    /** `withRoad`: also build the road the (unconnected) building needs. */
    onBuild(id: BuildingId, withRoad: boolean): void;
  };
  /** If set, a "Road from here" row is shown in the build list. */
  onRoadFrom?: () => void;
  note?: string;
  /**
   * An enemy building the player can see on this tile: the panel is titled with the building's
   * name and owner. `health` is only set while the tile is in sight.
   */
  enemyBuilding?: { type: BuildingId; owner: string; health?: string };
}

export interface TileInfoPanel {
  showTerrain(h: Hex, terrain: TerrainId, extra?: TerrainExtra): void;
  showBuilding(o: BuildingInfo): void;
  showCity(o: CityInfo): void;
  showUnit(o: UnitInfo): void;
  showArmy(o: ArmyInfo): void;
  showRoad(o: RoadInfo): void;
  /** Same as `showTerrain` (kept for existing callers). */
  show(h: Hex, terrain: TerrainId, extra?: TerrainExtra): void;
  hide(): void;
}

export function createTileInfoPanel(root: HTMLElement, onClose: () => void): TileInfoPanel {
  const panel = el('section', 'sheet tile-info');
  panel.hidden = true;

  const header = el('div', 'tile-info__header');
  const mark = el('span', 'tile-info__mark');
  mark.setAttribute('aria-hidden', 'true');
  const titles = el('div', 'tile-info__titles');
  const title = el('h2', 'sheet__title');
  const coords = el('p', 'tile-info__coords');
  titles.append(title, coords);
  const close = button('icon-button', '\u2715');
  close.setAttribute('aria-label', en.tileInfo.close);
  // Own unit on an own building: an icon button left of ✕ that opens the building.
  const openButton = button('unit-open-building', '');
  openButton.hidden = true;
  let onOpenBuilding: (() => void) | null = null;
  openButton.addEventListener('click', () => onOpenBuilding?.());
  header.append(mark, titles, openButton, close);

  const content = el('div', 'tile-info__content');
  panel.append(header, content);
  root.appendChild(panel);

  const hide = (): void => {
    panel.hidden = true;
  };
  close.addEventListener('click', () => {
    hide();
    onClose();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) {
      hide();
      onClose();
    }
  });

  /** Header mark: terrain swatch (null), drawn art (element) or a symbol (text). */
  function setHeader(
    h: Hex,
    name: string,
    glyph: HTMLElement | string | null,
    terrain: TerrainId,
  ): void {
    const { col, row } = axialToOffset(h);
    openButton.hidden = true;
    onOpenBuilding = null;
    title.textContent = name;
    coords.textContent = `${en.tileInfo.tile} ${col + 1}/${row + 1}`;
    if (glyph === null) {
      mark.replaceChildren();
      mark.className = 'tile-info__mark tile-info__mark--swatch';
      mark.style.background = cssColor(theme.terrainColors[terrain]);
    } else {
      mark.replaceChildren(glyph);
      mark.className = 'tile-info__mark tile-info__mark--icon';
      mark.style.background = '';
    }
  }

  function terrainLine(terrain: TerrainId): HTMLElement {
    return el('p', 'tile-info__terrain', en.terrain[terrain]);
  }

  function demolishButton(onDemolish: () => void): HTMLButtonElement {
    const b = button('btn btn--danger tile-info__demolish', en.ui.demolish);
    b.addEventListener('click', onDemolish);
    return b;
  }

  function line(text: string, tone?: 'ok' | 'problem' | 'neutral'): HTMLElement {
    if (!tone) return el('p', 'tile-info__line', text);
    const p = el('p', `tile-info__bullet is-${tone}`);
    p.append(el('span', 'status-dot'), document.createTextNode(text));
    return p;
  }

  // Marketplace: show all goods or only the ones in stock (kept while the panel stays open).
  let showAllGoods = false;

  function tradeSection(t: TradeInfo, rerender: () => void): HTMLElement {
    const { sellAmount, sellPrice, buyPrice, bulkLots } = economyConfig.market;
    const wrap = el('div', 'trade');
    wrap.appendChild(
      el(
        'p',
        'trade__rates',
        fill(en.market.rates, {
          sellAmount,
          sellPrice: formatDrachmas(sellPrice),
          buyPrice: formatDrachmas(buyPrice),
        }),
      ),
    );
    if (!t.enabled) wrap.appendChild(el('p', 'trade__hint', en.market.disabled));
    const rows = tradeRows(t.stock, t.enabled, showAllGoods, t.nets);
    const list = el('ul', 'trade__list');
    for (const r of rows) {
      const li = el('li', 'trade__row');
      const icon = el('span', 'trade__icon');
      icon.setAttribute('aria-hidden', 'true');
      icon.appendChild(goodIcon(r.good));
      const body = el('span', 'trade__body');
      body.append(
        el('span', 'trade__name', en.goods[r.good]),
        el('span', 'trade__amount', String(r.amount)),
      );
      const sell = button(
        'btn btn--secondary trade__button',
        fill(en.market.sell, { n: sellAmount }),
      );
      sell.disabled = !r.canSell;
      sell.setAttribute(
        'aria-label',
        fill(en.market.sellLabel, {
          n: sellAmount,
          good: en.goods[r.good],
          price: formatDrachmas(sellPrice),
        }),
      );
      sell.addEventListener('click', () => t.onSell(r.good, 1));
      const buy = button('btn btn--secondary trade__button', fill(en.market.buy, { n: 1 }));
      buy.disabled = !r.canBuy;
      buy.setAttribute(
        'aria-label',
        fill(en.market.buyLabel, {
          n: 1,
          good: en.goods[r.good],
          price: formatDrachmas(buyPrice),
        }),
      );
      buy.addEventListener('click', () => t.onBuy(r.good, 1));
      const sellBulk = button(
        'btn btn--secondary trade__button',
        fill(en.market.sellBulk, { n: bulkLots }),
      );
      sellBulk.disabled = !r.canSellBulk;
      sellBulk.setAttribute(
        'aria-label',
        fill(en.market.sellBulkLabel, {
          n: sellAmount * bulkLots,
          good: en.goods[r.good],
          price: formatDrachmas(sellPrice * bulkLots),
        }),
      );
      sellBulk.addEventListener('click', () => t.onSell(r.good, bulkLots));
      const buyBulk = button(
        'btn btn--secondary trade__button',
        fill(en.market.buyBulk, { n: bulkLots }),
      );
      buyBulk.disabled = !r.canBuyBulk;
      buyBulk.setAttribute(
        'aria-label',
        fill(en.market.buyBulkLabel, {
          n: bulkLots,
          good: en.goods[r.good],
          price: formatDrachmas(buyPrice * bulkLots),
        }),
      );
      buyBulk.addEventListener('click', () => t.onBuy(r.good, bulkLots));
      // 2 x 2 grid: single trade on top, bulk trade below.
      const buttons = el('span', 'trade__buttons');
      buttons.append(sell, buy, sellBulk, buyBulk);
      li.append(icon, body, buttons);
      list.appendChild(li);
    }
    if (rows.length === 0) wrap.appendChild(el('p', 'trade__hint', en.market.nothing));
    else wrap.appendChild(list);
    const toggle = button(
      'btn btn--secondary trade__toggle',
      showAllGoods ? en.market.showOwned : en.market.showAll,
    );
    toggle.addEventListener('click', () => {
      showAllGoods = !showAllGoods;
      rerender();
    });
    wrap.appendChild(toggle);
    return wrap;
  }

  /** Barracks, harbor or city center: one row per unit type; ready rows train with one tap. */
  function trainSection(t: TrainInfo, title: string = en.unitText.train): HTMLElement {
    const wrap = el('div', 'build-here');
    wrap.appendChild(el('h3', 'build-here__title', title));
    if (t.pending) {
      wrap.appendChild(
        el('p', 'tile-info__hint', fill(en.unitText.training, { unit: en.units[t.pending] })),
      );
    }
    wrap.appendChild(el('p', 'tile-info__hint', upkeepText()));
    for (const o of t.options) {
      const def = UNITS[o.id];
      const ok = o.state === 'ok' && !t.pending;
      const item = button(`build-item build-item--here${ok ? '' : ' is-muted'}`, '');
      item.disabled = !ok;
      const icon = el('span', 'build-item__icon');
      icon.setAttribute('aria-hidden', 'true');
      icon.appendChild(unitIcon(o.id));
      const body = el('span', 'build-item__body');
      body.appendChild(el('span', 'build-item__name', en.units[o.id]));
      const sub = el('span', 'build-item__effect');
      if (o.state === 'locked' && o.level) {
        sub.textContent = fill(en.ui.fromLevel, { level: en.levels[o.level] });
      } else if (o.state === 'noResidents') {
        sub.textContent = fill(en.unitText.needsResidents, { n: o.residentsNeeded ?? 0 });
      } else if (o.state === 'unaffordable' && o.missing) {
        sub.className = 'build-item__missing';
        sub.textContent = formatMissing(o.missing);
      } else {
        const parts: Node[] = GOOD_IDS.filter((g) => (def.cost[g] ?? 0) > 0).map((g) =>
          goodText(g, `${def.cost[g]} ${en.goods[g]}`),
        );
        if (def.residents > 0) parts.push(document.createTextNode(formatResidents(def.residents)));
        parts.forEach((part, i) => {
          if (i > 0) sub.appendChild(document.createTextNode(', '));
          sub.appendChild(part);
        });
      }
      body.appendChild(sub);
      body.appendChild(el('span', 'build-item__stats', unitStatLine(o.id)));
      if (o.state === 'ok') {
        body.appendChild(
          t.pending
            ? el('span', 'build-item__stats', trainBusyText(t.building))
            : el('span', 'build-item__gain', en.unitText.readyNextTurn),
        );
      }
      item.append(icon, body);
      if (ok) item.addEventListener('click', () => t.onTrain(o.id));
      wrap.appendChild(item);
    }
    return wrap;
  }

  /** "Aboard: 1 / 2" and one 48 px button per passenger (tap = select it, then tap a shore tile). */
  function cargoSection(c: NonNullable<UnitInfo['cargo']>): HTMLElement {
    const wrap = el('div', 'build-here');
    wrap.appendChild(el('h3', 'build-here__title', cargoText(c.passengers.length, c.capacity)));
    if (c.passengers.length === 0) {
      wrap.appendChild(el('p', 'tile-info__hint', en.unitText.aboardEmpty));
    }
    for (const p of c.passengers) {
      const item = button('build-item build-item--here', '');
      item.setAttribute('aria-label', fill(en.unitText.landAria, { unit: en.units[p.type] }));
      const icon = el('span', 'build-item__icon');
      icon.setAttribute('aria-hidden', 'true');
      icon.appendChild(unitIcon(p.type, ownerColor(p.owner)));
      const body = el('span', 'build-item__body');
      body.appendChild(el('span', 'build-item__name', en.units[p.type]));
      body.appendChild(
        el('span', 'build-item__effect', fill(en.unitText.hp, { hp: p.hp, max: UNITS[p.type].hp })),
      );
      item.append(icon, body);
      item.addEventListener('click', () => c.onSelect(p.id));
      wrap.appendChild(item);
    }
    return wrap;
  }

  /** One row of equally wide buttons: stop the order, pick the army, guard. */
  function unitActions(o: UnitInfo): HTMLElement | null {
    const row = el('div', 'unit-actions');
    const add = (label: string, onClick: () => void): void => {
      const b = button('btn btn--secondary', label);
      b.addEventListener('click', onClick);
      row.appendChild(b);
    };
    if (o.order) add(o.order.army ? en.army.stop : en.orders.stop, o.order.onStop);
    if (o.army) add(fill(en.army.button, { n: o.army.count }), o.army.onArmy);
    if (o.guard) add(o.guard.on ? en.unitText.endGuard : en.unitText.guard, o.guard.onToggle);
    return row.childElementCount > 0 ? row : null;
  }

  function showUnit(o: UnitInfo): void {
    const def = UNITS[o.unit.type];
    setHeader(
      o.hex,
      en.units[o.unit.type],
      unitIcon(o.unit.type, ownerColor(o.unit.owner)),
      o.terrain,
    );
    const nodes: HTMLElement[] = [];
    if (!o.own) nodes.push(el('p', 'unit-tag', en.unitText.enemy));
    const hp = el('div', 'hp');
    const track = el('span', 'hp__track');
    const fillBar = el('span', 'hp__fill');
    const ratio = Math.max(0, Math.min(1, o.unit.hp / def.hp));
    fillBar.style.width = `${Math.round(ratio * 100)}%`;
    if (ratio <= 0.34) fillBar.classList.add('is-low');
    track.appendChild(fillBar);
    hp.append(track, el('span', 'hp__text', fill(en.unitText.hp, { hp: o.unit.hp, max: def.hp })));
    nodes.push(hp);
    // Own units: compact panel (name, HP, moves, status), so the map stays visible above it.
    if (!o.own) nodes.push(el('p', 'tile-info__line', unitStatLine(o.unit.type)));
    if (o.own) {
      nodes.push(
        el('p', 'tile-info__line tile-info__stats', ownUnitStatLine(o.unit.type, o.unit.movesLeft)),
      );
      const status = unitStatus(o.unit, o.hasTargets ?? false);
      // A capturing unit has to stay where it is, so that replaces "Ready".
      const statusText = o.capturing
        ? capturePanelText(o.capturing, true)
        : o.order
          ? onTheWayText(o.order.turns, o.order.guess)
          : o.guard?.on
            ? en.unitText.statusGuard
            : unitStatusText(status);
      const waits = o.guard?.on || status === 'done' || status === 'fresh';
      const tone = o.capturing || o.order || !waits ? 'ok' : 'neutral';
      const row = el('p', `tile-info__status is-${tone}`);
      row.append(el('span', 'status-dot'), document.createTextNode(statusText));
      nodes.push(row);
      if (o.legend) nodes.push(el('p', 'tile-info__legend', o.legend));
    } else {
      if (o.capturing) {
        const row = el('p', 'tile-info__status is-problem');
        row.append(
          el('span', 'status-dot'),
          document.createTextNode(capturePanelText(o.capturing, false)),
        );
        nodes.push(row);
      }
      nodes.push(terrainLine(o.terrain));
    }
    if (o.own && o.aboard) {
      nodes.push(el('p', 'tile-info__hint', aboardText(o.aboard.state)));
      const back = button('btn btn--secondary unit-stop', en.unitText.backToShip);
      back.addEventListener('click', o.aboard.onShip);
      nodes.push(back);
    }
    if (o.own && o.cargo) nodes.push(cargoSection(o.cargo));
    if (o.own && o.openBuilding) {
      const { type, name, onOpen } = o.openBuilding;
      const label = fill(en.unitText.openBuilding, { building: name.toLowerCase() });
      openButton.replaceChildren(buildingIcon(type));
      openButton.setAttribute('aria-label', label);
      openButton.title = label;
      openButton.hidden = false;
      onOpenBuilding = onOpen;
    }
    if (o.own && o.found) {
      const found = o.found;
      const b = button('btn btn--primary unit-found', en.unitText.foundCity);
      b.disabled = !found.ok;
      if (found.ok) b.addEventListener('click', found.onFound);
      nodes.push(b);
      if (!found.ok && found.reason) nodes.push(el('p', 'city-next__reason', found.reason));
    }
    // Last: a settler's "Found city here" is the more important button.
    const actions = o.own ? unitActions(o) : null;
    if (actions) nodes.push(actions);
    content.replaceChildren(...nodes);
    content.scrollTop = 0;
    panel.hidden = false;
  }

  function showBuildingInner(o: BuildingInfo): void {
    setHeader(o.hex, en.buildings[o.type], buildingIcon(o.type), o.terrain);
    // A training building with an order shows that instead of "No production".
    const training = o.train?.pending && o.status.kind === 'noProduction' ? o.train.pending : null;
    const status = el('p', `tile-info__status is-${training ? 'ok' : statusTone(o.status)}`);
    status.append(
      el('span', 'status-dot'),
      document.createTextNode(
        training
          ? fill(en.unitText.training, { unit: en.units[training] })
          : formatStatus(o.status),
      ),
    );
    const nodes: HTMLElement[] = [status];
    const perTurn = perTurnText(o.type);
    if (perTurn) nodes.push(el('p', 'tile-info__line', perTurn));
    if (o.workers.needed > 0) {
      nodes.push(
        el(
          'p',
          'tile-info__line',
          fill(en.buildingText.workersAssigned, {
            assigned: o.workers.assigned,
            needed: o.workers.needed,
          }),
        ),
      );
    }
    if (o.health) nodes.push(el('p', 'tile-info__line', healthText(o.health.hp, o.health.max)));
    if (o.trade) nodes.push(tradeSection(o.trade, () => showBuildingInner(o)));
    if (o.train) nodes.push(trainSection(o.train));
    nodes.push(terrainLine(o.terrain));
    const actions = el('div', 'tile-info__actions');
    if (o.onTogglePause && canPause(o.type, o.workers.needed)) {
      const pause = button(
        'btn btn--secondary tile-info__pause',
        o.paused ? en.ui.resume : en.ui.pause,
      );
      pause.addEventListener('click', o.onTogglePause);
      actions.appendChild(pause);
    }
    if (o.onDemolish) actions.appendChild(demolishButton(o.onDemolish));
    if (actions.childElementCount > 0) nodes.push(actions);
    if (o.connect) nodes.splice(1, 0, connectSection(o.connect));
    content.replaceChildren(...nodes);
    panel.hidden = false;
  }

  /** "Connect with road (N wood)": one tap builds the cheapest road to the network. */
  function connectSection(c: NonNullable<BuildingInfo['connect']>): HTMLElement {
    const wrap = el('div', 'tile-info__connect');
    const btn = button(
      'btn btn--primary tile-info__road',
      fill(en.tileInfo.connectRoad, { cost: formatGoods(c.cost) }),
    );
    btn.disabled = !c.ok;
    btn.addEventListener('click', c.onConnect);
    wrap.appendChild(btn);
    if (c.reason) wrap.appendChild(el('p', 'city-next__reason', c.reason));
    return wrap;
  }

  function checkMark(ok: boolean): HTMLElement {
    const m = el('span', `check${ok ? ' is-done' : ''}`, ok ? '\u2713' : '\u25CB');
    m.setAttribute('role', 'img');
    m.setAttribute('aria-label', ok ? en.cityPanel.done : en.cityPanel.open);
    return m;
  }

  function showCity(o: CityInfo): void {
    setHeader(
      o.hex,
      fill(en.cityPanel.title, { name: o.name, level: en.levels[o.level] }),
      buildingIcon('cityCenter'),
      o.terrain,
    );
    const nodes: HTMLElement[] = [];
    const rows = el('dl', 'tile-info__rows');
    const row = el('div', 'tile-info__row');
    row.append(
      el('dt', '', en.cityPanel.residents),
      el('dd', '', `${o.stats.residents} / ${o.stats.housing}`),
    );
    rows.appendChild(row);
    nodes.push(rows);

    const growth = growthState(o.level, o.stats, o.stock);
    nodes.push(line(growthText(growth), growth.kind === 'growing' ? 'ok' : 'problem'));
    nodes.push(line(fill(en.cityPanel.eats, { n: o.stats.foodPerTurn })));
    nodes.push(line(fill(en.cityPanel.taxes, { amount: formatDrachmas(o.stats.taxPerTurn) })));
    for (const need of o.stats.needs) {
      nodes.push(line(needText(need), need.inStock ? 'ok' : 'problem'));
    }

    const next = el('div', 'city-next');
    if (o.check.to) {
      const target = formatAdvanceTo(o.check.to);
      next.appendChild(el('h3', 'city-next__title', target));
      const list = el('ul', 'city-next__list');
      for (const r of advanceRows(o.check)) {
        const li = el('li', `city-next__row${r.ok ? ' is-done' : ''}`);
        const text = el('span', 'city-next__text');
        if (r.parts) {
          text.appendChild(document.createTextNode(`${en.ui.cost}: `));
          r.parts.forEach((part, i) => {
            if (i > 0) text.appendChild(document.createTextNode(', '));
            text.appendChild(
              goodText(
                part.good,
                `${part.amount} ${en.goods[part.good]}`,
                `cost-part${part.missing ? ' is-missing' : ''}`,
              ),
            );
          });
        } else {
          text.textContent = r.text;
        }
        li.append(checkMark(r.ok), text);
        list.appendChild(li);
      }
      next.appendChild(list);
      if (o.landGain !== undefined) {
        next.appendChild(el('p', 'city-next__land', landGainText(o.check.to, o.landGain)));
      }
      if (o.onAdvance) {
        const advance = button('btn btn--primary city-next__button', target);
        advance.disabled = !o.check.canAdvance;
        advance.addEventListener('click', o.onAdvance);
        next.appendChild(advance);
        const reason = advanceBlockReason(o.check);
        if (reason) next.appendChild(el('p', 'city-next__reason', reason));
      }
    } else {
      next.appendChild(el('p', 'city-next__top', en.cityPanel.topLevel));
    }
    nodes.push(next);
    if (o.train) nodes.push(trainSection(o.train, en.cityPanel.trainSettler));
    content.replaceChildren(...nodes);
    panel.hidden = false;
  }

  /** One row of the "Build here" list. */
  function buildRow(
    o: BuildOption,
    stock: Stock,
    onBuild: (id: BuildingId, withRoad: boolean) => void,
  ): HTMLElement {
    const ok = o.state === 'ok';
    // Unconnected building: one tap builds it AND the road, if both are affordable together.
    const roadTiles = ok ? (o.roadTiles ?? 0) : 0;
    const withRoad = roadTiles > 0 && canAfford(stock, costWithRoad(o.cost, roadTiles));
    const item = button(`build-item build-item--here${ok ? '' : ' is-muted'}`, '');
    item.disabled = !ok;
    const icon = el('span', 'build-item__icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.appendChild(buildingIcon(o.id));
    const body = el('span', 'build-item__body');
    body.appendChild(el('span', 'build-item__name', en.buildings[o.id]));
    const sub = el('span', 'build-item__effect');
    if (o.state === 'locked' && o.level) {
      sub.textContent = fill(en.ui.fromLevel, { level: en.levels[o.level] });
    } else if (o.state === 'limit') {
      sub.textContent = fill(en.ui.towerLimitReached, { used: o.used ?? 0, max: o.max ?? 0 });
    } else if (o.state === 'unaffordable' && o.missing) {
      sub.className = 'build-item__missing';
      sub.textContent = formatMissing(o.missing);
    } else {
      costParts(o.cost, stock).forEach((part, i) => {
        if (i > 0) sub.appendChild(document.createTextNode(', '));
        sub.appendChild(goodText(part.good, `${part.amount} ${en.goods[part.good]}`));
      });
    }
    if (o.gain !== undefined && o.state !== 'locked' && o.state !== 'limit') {
      if (sub.childNodes.length > 0) sub.appendChild(document.createTextNode(' · '));
      sub.appendChild(el('span', 'build-item__gain', formatTileGain(o.gain)));
    }
    body.appendChild(sub);
    if (ok && o.noRoad) {
      body.appendChild(el('span', 'build-item__missing', en.flow.noRoadReach));
    }
    if (roadTiles > 0) {
      body.appendChild(
        el(
          'span',
          withRoad ? 'build-item__road' : 'build-item__missing',
          withRoad
            ? fill(en.tileInfo.plusRoad, { cost: formatGoods(costWithRoad({}, roadTiles)) })
            : en.tileInfo.notConnectedShort,
        ),
      );
    }
    item.append(icon, body);
    if (ok) item.addEventListener('click', () => onBuild(o.id, withRoad));
    return item;
  }

  /** The "Road from here" row of the "Build here" list (starts the road flow at this tile). */
  function roadRow(onRoadFrom: () => void): HTMLElement {
    const item = button('build-item build-item--here', '');
    const icon = el('span', 'build-item__icon', '\u{1F6E4}\uFE0F');
    icon.setAttribute('aria-hidden', 'true');
    const body = el('span', 'build-item__body');
    body.appendChild(el('span', 'build-item__name', en.tileInfo.roadFromHere));
    body.appendChild(
      el('span', 'build-item__effect', `${formatGoods(economyConfig.roadCost)} ${en.ui.perTile}`),
    );
    item.append(icon, body);
    item.addEventListener('click', onRoadFrom);
    return item;
  }

  function showTerrain(h: Hex, terrain: TerrainId, extra: TerrainExtra = {}): void {
    const enemy = extra.enemyBuilding;
    if (enemy) setHeader(h, en.buildings[enemy.type], buildingIcon(enemy.type), terrain);
    else setHeader(h, en.terrain[terrain], null, terrain);
    const list = el('dl', 'tile-info__rows');
    for (const r of tileInfoRows(terrain)) {
      const wrap = el('div', 'tile-info__row');
      wrap.append(el('dt', '', r.label), el('dd', '', r.value));
      list.appendChild(wrap);
    }
    const nodes: HTMLElement[] = [list, el('p', 'tile-info__note', en.terrainNote[terrain])];
    if (enemy) {
      nodes.unshift(el('p', 'tile-info__line', enemy.owner), terrainLine(terrain));
      if (enemy.health) nodes.splice(2, 0, el('p', 'tile-info__line', enemy.health));
    }
    if (extra.note) nodes.push(el('p', 'tile-info__hint', extra.note));
    const build = extra.build;
    if ((build && build.options.length > 0) || extra.onRoadFrom) {
      const section = el('div', 'build-here');
      section.appendChild(el('h3', 'build-here__title', en.tileInfo.buildHere));
      if (build) {
        for (const o of build.options) section.appendChild(buildRow(o, build.stock, build.onBuild));
      }
      if (extra.onRoadFrom) section.appendChild(roadRow(extra.onRoadFrom));
      nodes.push(section);
    }
    content.replaceChildren(...nodes);
    content.scrollTop = 0;
    panel.hidden = false;
  }

  return {
    showTerrain,
    show: showTerrain,
    showBuilding: showBuildingInner,
    showCity,
    showUnit,
    showArmy(o) {
      setHeader({ q: 0, r: 0 }, o.title, unitIcon(o.unit, ownerColor()), 'plains');
      // An army stands on several tiles: no tile number.
      coords.textContent = '';
      content.replaceChildren(
        el('p', 'tile-info__line', o.composition),
        el('p', 'tile-info__hint', en.army.hint),
      );
      panel.hidden = false;
    },
    showRoad(o) {
      setHeader(o.hex, en.ui.road, '\u{1F6E4}\uFE0F', o.terrain);
      content.replaceChildren(terrainLine(o.terrain), demolishButton(o.onDemolish));
      panel.hidden = false;
    },
    hide,
  };
}
