// What can be built on one tapped tile (pure function, no DOM).
import type { Hex } from '../core/hex';
import { tileIndex } from '../core/map';
import {
  buildingCost,
  checkPlacement,
  roadConnection,
  roadField,
  territoryGain,
  towerUsage,
  type RoadField,
} from '../core/rules';
import type { GameState, PlayerId } from '../core/state';
import {
  BUILDING_IDS,
  BUILDINGS,
  economyConfig,
  type BuildingId,
  type CityLevel,
  type Goods,
} from '../data';

export interface BuildOption {
  id: BuildingId;
  /** What the next building of this type costs the player (`buildingCost`). */
  cost: Goods;
  state: 'ok' | 'unaffordable' | 'locked' | 'limit';
  /** unaffordable: the goods that are missing. */
  missing?: Goods;
  /** locked: the city level the building needs. */
  level?: CityLevel;
  /** limit: watchtowers the city has and the most it may have. */
  used?: number;
  max?: number;
  /** Buildings that claim land: the number of new tiles the player would gain. */
  gain?: number;
  /** ok buildings that need a road link: new road tiles needed (> 0 only; absent = connected). */
  roadTiles?: number;
  /** ok buildings that need a road link but no road can reach the tile. */
  noRoad?: boolean;
}

/** Does the building only work when connected to a storage (producers, staffed buildings, wonder)? */
export function needsConnection(id: BuildingId): boolean {
  const def = BUILDINGS[id];
  if (def.isStorage) return false;
  return id === 'wonder' || def.workers > 0 || Object.keys(def.outputs).length > 0;
}

/** Building cost plus the road tiles it needs (all goods summed). */
export function costWithRoad(cost: Goods, roadTiles: number): Goods {
  const total: Goods = { ...cost };
  for (const [id, amount] of Object.entries(economyConfig.roadCost)) {
    const good = id as keyof Goods;
    total[good] = (total[good] ?? 0) + (amount ?? 0) * roadTiles;
  }
  return total;
}

const ORDER: Record<BuildOption['state'], number> = { ok: 0, unaffordable: 1, limit: 2, locked: 3 };

/**
 * All buildings that belong on this tile: buildable now, too expensive, or locked by city level.
 * Buildings that do not fit the tile (terrain, neighbours, occupied, foreign land) are left out.
 */
export function buildOptionsFor(state: GameState, player: PlayerId, hex: Hex): BuildOption[] {
  // The road field is the same for every row: compute it once, and only if a row needs it.
  let field: RoadField | null = null;
  // Null = no road can reach the tile; 0 = connected already.
  const roadTilesFor = (): number | null => {
    field ??= roadField(state, player);
    return roadConnection(state, field, hex)?.cost ?? null;
  };

  // The level check comes before the terrain check in `checkPlacement`; to tell whether a locked
  // building would fit the tile at all, ask again as if the city were a metropolis (lazy copy).
  let maxLevelState: GameState | null = null;
  const fitsIgnoringLevel = (id: BuildingId): boolean => {
    if (!maxLevelState) {
      maxLevelState = structuredClone(state);
      for (const c of maxLevelState.cities) c.level = 'metropolis';
    }
    const err = checkPlacement(maxLevelState, player, id, hex);
    return err === null || err.code === 'notAffordable';
  };

  const options: BuildOption[] = [];
  for (const id of BUILDING_IDS) {
    const def = BUILDINGS[id];
    if (!def.playerCanBuild) continue;
    const err = checkPlacement(state, player, id, hex);
    const cost = buildingCost(state, player, id);
    let option: BuildOption;
    if (err === null) {
      option = { id, cost, state: 'ok' };
      const tiles = needsConnection(id) ? roadTilesFor() : 0;
      if (needsConnection(id)) {
        if (tiles === null) option.noRoad = true;
        else if (tiles > 0) option.roadTiles = tiles;
      }
    } else if (err.code === 'notAffordable') {
      option = { id, cost, state: 'unaffordable', missing: err.missing };
    } else if (err.code === 'levelTooLow' && fitsIgnoringLevel(id)) {
      option = { id, cost, state: 'locked', level: err.level };
    } else if (err.code === 'towerLimit') {
      const cityId = state.tileCity[tileIndex(state.map, hex)];
      option = {
        id,
        cost,
        state: 'limit',
        used: towerUsage(state, player, cityId).used,
        max: err.max,
      };
    } else continue;
    if (def.territoryRadius > 0)
      option.gain = territoryGain(state, hex, def.territoryRadius).length;
    options.push(option);
  }
  // Stable sort: ok first, then unaffordable, then locked; BUILDING_IDS order inside each group.
  return options.sort((a, b) => ORDER[a.state] - ORDER[b.state]);
}
