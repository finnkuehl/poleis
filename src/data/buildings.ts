// Buildings (see docs/GAME_DESIGN.md, section 5).
// To rebalance: change costs, workers, inputs and outputs below.

import type { Goods } from './goods';
import type { TerrainId } from './terrain';

export type BuildingId =
  | 'cityCenter'
  | 'storehouse'
  | 'borderTower'
  | 'barracks'
  | 'harbor'
  | 'house'
  | 'woodcutter'
  | 'quarry'
  | 'farm'
  | 'fishery'
  | 'sawmill'
  | 'oliveGrove'
  | 'oilPress'
  | 'mine'
  | 'smelter'
  | 'vineyard'
  | 'winery'
  | 'marketplace'
  | 'temple'
  | 'wonder';

/** City levels (see cityLevels.ts). */
export type CityLevel = 'settlement' | 'polis' | 'metropolis';

/** Build-menu group AND worker priority (food first, then raw materials, then processing). */
export type BuildingCategory = 'city' | 'food' | 'raw' | 'processing';

/**
 * One way to place a building: the tile's terrain must be in `on`.
 * If `nextTo` is set, at least one neighboring tile must have one of those terrains.
 */
export interface PlacementOption {
  on: readonly TerrainId[];
  nextTo?: readonly TerrainId[];
}

export interface BuildingDef {
  category: BuildingCategory;
  /** Any one of these options is enough. */
  placement: readonly PlacementOption[];
  /** Goods paid once when building. */
  cost: Goods;
  /**
   * Optional: every building of this type the player already owns adds this to the cost.
   * Example: cost { stone: 10 } and step { stone: 10 } make the 1st cost 10, the 2nd 20, the 3rd 30.
   */
  costStepPerOwned?: Goods;
  /** Workers needed to produce. */
  workers: number;
  /** Goods consumed per turn. */
  inputs: Goods;
  /** Goods produced per turn. */
  outputs: Goods;
  /** Residents the building houses. */
  housing: number;
  /** Connection point for roads (city center, storehouse, harbor). */
  isStorage: boolean;
  /** Territory claimed around the building (0 = claims nothing). */
  territoryRadius: number;
  /** City level needed to build it. */
  minLevel: CityLevel;
  /** false = the player cannot build it (city center: placed at game start / by settlers). */
  playerCanBuild: boolean;
  icon: string;
}

/** All buildings in build-menu order. */
export const BUILDING_IDS: readonly BuildingId[] = [
  'cityCenter',
  'storehouse',
  'borderTower',
  'barracks',
  'harbor',
  'house',
  'woodcutter',
  'quarry',
  'farm',
  'fishery',
  'sawmill',
  'oliveGrove',
  'oilPress',
  'mine',
  'smelter',
  'vineyard',
  'winery',
  'marketplace',
  'temple',
  'wonder',
];

// "Nature rule": raw-material buildings need their own terrain. Every other building (storage,
// housing, workshops, barracks, market, temple, wonder, watchtower) fits on open land = plains
// OR hills. Forest and mountains stay reserved for the raw-material building that needs them.
const onPlains: readonly PlacementOption[] = [{ on: ['plains'] }];
const onOpenLand: readonly PlacementOption[] = [{ on: ['plains', 'hills'] }];
// Open land next to coastal water (fishery, harbor).
const onCoast: readonly PlacementOption[] = [{ on: ['plains', 'hills'], nextTo: ['coast'] }];

export const BUILDINGS: Record<BuildingId, BuildingDef> = {
  // Start building: storage, +4 housing, claims radius 2. Cannot be built by the player.
  // Feeds a little by itself (2 grain per turn, no workers = food for 4 residents), so a city never gets stuck.
  cityCenter: {
    category: 'city',
    placement: onPlains,
    cost: {},
    workers: 0,
    inputs: {},
    outputs: { grain: 2 },
    housing: 4,
    isStorage: true,
    territoryRadius: 2,
    minLevel: 'settlement',
    playerCanBuild: false,
    icon: '🏛️',
  },
  // Extra connection point for roads.
  storehouse: {
    category: 'city',
    placement: onOpenLand,
    cost: { wood: 4, stone: 2 },
    workers: 0,
    inputs: {},
    outputs: {},
    housing: 0,
    isStorage: true,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '📦',
  },
  // Claims radius 2 around itself (only unclaimed tiles), so the city can grow outwards.
  borderTower: {
    category: 'city',
    placement: onOpenLand,
    cost: { wood: 2, stone: 4 },
    workers: 0,
    inputs: {},
    outputs: {},
    housing: 0,
    isStorage: false,
    territoryRadius: 2,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '🗼',
  },
  // Trains land units (also settlers); the unit appears next turn.
  barracks: {
    category: 'city',
    placement: onOpenLand,
    cost: { planks: 6, stone: 4 },
    workers: 0,
    inputs: {},
    outputs: {},
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '🏰',
  },
  // Plains next to coastal water. Trains ships; the ship appears next turn on a free water tile
  // next to the harbor. Also a road connection point, like a storehouse.
  harbor: {
    category: 'city',
    placement: onCoast,
    cost: { planks: 8, stone: 4 },
    workers: 1,
    inputs: {},
    outputs: {},
    housing: 0,
    isStorage: true,
    territoryRadius: 0,
    minLevel: 'polis',
    playerCanBuild: true,
    icon: '⚓',
  },
  // +8 housing.
  house: {
    category: 'city',
    placement: onOpenLand,
    cost: { wood: 3 },
    workers: 0,
    inputs: {},
    outputs: {},
    housing: 8,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '🏠',
  },
  // On forest, or on plains/hills next to forest: +3 wood per turn.
  woodcutter: {
    category: 'raw',
    placement: [{ on: ['forest'] }, { on: ['plains', 'hills'], nextTo: ['forest'] }],
    cost: { wood: 2 },
    workers: 1,
    inputs: {},
    outputs: { wood: 3 },
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '🪓',
  },
  // On hills or mountains, or on plains next to hills/mountains: +2 stone per turn.
  quarry: {
    category: 'raw',
    placement: [{ on: ['hills', 'mountains'] }, { on: ['plains'], nextTo: ['hills', 'mountains'] }],
    cost: { wood: 3 },
    workers: 1,
    inputs: {},
    outputs: { stone: 2 },
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '⛏️',
  },
  // +6 grain per turn, needs 3 workers (grain is food: feeds as well per worker as a fishery).
  farm: {
    category: 'food',
    placement: onPlains,
    cost: { wood: 3 },
    workers: 3,
    inputs: {},
    outputs: { grain: 6 },
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '🚜',
  },
  // Plains or hills next to coastal water: +4 fish per turn, needs 2 workers.
  fishery: {
    category: 'food',
    placement: onCoast,
    cost: { wood: 3 },
    workers: 2,
    inputs: {},
    outputs: { fish: 4 },
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '🎣',
  },
  // 2 wood -> 2 planks per turn.
  sawmill: {
    category: 'processing',
    placement: onOpenLand,
    cost: { wood: 4, stone: 2 },
    workers: 1,
    inputs: { wood: 2 },
    outputs: { planks: 2 },
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '🪚',
  },
  // Plains or hills: +4 olives per turn, needs 2 workers.
  oliveGrove: {
    category: 'raw',
    placement: [{ on: ['plains', 'hills'] }],
    cost: { planks: 4 },
    workers: 2,
    inputs: {},
    outputs: { olives: 4 },
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '🌳',
  },
  // 4 olives -> 4 oil per turn, needs 2 workers.
  oilPress: {
    category: 'processing',
    placement: onOpenLand,
    cost: { planks: 4, stone: 3 },
    workers: 2,
    inputs: { olives: 4 },
    outputs: { oil: 4 },
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '⚙️',
  },
  // Only on mountains: +2 ore per turn, needs 2 workers.
  mine: {
    category: 'raw',
    placement: [{ on: ['mountains'] }],
    cost: { wood: 5, stone: 3 },
    workers: 2,
    inputs: {},
    outputs: { ore: 2 },
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '⚒️',
  },
  // 2 ore + 1 wood -> 1 bronze per turn.
  smelter: {
    category: 'processing',
    placement: onOpenLand,
    cost: { planks: 2, stone: 4 },
    workers: 1,
    inputs: { ore: 2, wood: 1 },
    outputs: { bronze: 1 },
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '🔥',
  },
  // Polis: hills only: +4 grapes per turn, needs 2 workers.
  vineyard: {
    category: 'raw',
    placement: [{ on: ['hills'] }],
    cost: { planks: 4, stone: 2 },
    workers: 2,
    inputs: {},
    outputs: { grapes: 4 },
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'polis',
    playerCanBuild: true,
    icon: '🍇',
  },
  // Polis: 4 grapes -> 4 wine per turn, needs 2 workers.
  winery: {
    category: 'processing',
    placement: onOpenLand,
    cost: { planks: 4, stone: 4 },
    workers: 2,
    inputs: { grapes: 4 },
    outputs: { wine: 4 },
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'polis',
    playerCanBuild: true,
    icon: '🛢️',
  },
  // From the start: no production; while connected and staffed, goods can be traded for drachmas.
  marketplace: {
    category: 'city',
    placement: onOpenLand,
    cost: { planks: 6, stone: 6 },
    workers: 1,
    inputs: {},
    outputs: {},
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'settlement',
    playerCanBuild: true,
    icon: '⚖️',
  },
  // Polis: no workers, no production (victory points come in M5).
  temple: {
    category: 'city',
    placement: onOpenLand,
    cost: { stone: 10, oil: 4 },
    // Each further temple costs more: the 2nd twice, the 3rd three times the base cost, and so on.
    costStepPerOwned: { stone: 10, oil: 4 },
    workers: 0,
    inputs: {},
    outputs: {},
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'polis',
    playerCanBuild: true,
    icon: '🔱',
  },
  // World wonder (victory rules in victory.ts): the whole cost is paid when placing (including
  // 300 drachmas). It is built over `wonderConfig.buildTurns` working turns and needs its full
  // crew (6 workers) and a road connection for each of them. A completed wonder needs no workers
  // any more.
  wonder: {
    category: 'city',
    placement: onOpenLand,
    cost: { stone: 80, planks: 60, bronze: 30, wine: 20, drachmas: 300 },
    workers: 6,
    inputs: {},
    outputs: {},
    housing: 0,
    isStorage: false,
    territoryRadius: 0,
    minLevel: 'metropolis',
    playerCanBuild: true,
    icon: '🗿',
  },
};
