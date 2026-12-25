// GameState types (plain, JSON-serializable object).

import {
  CIV_IDS,
  economyConfig,
  gameConfig,
  GOOD_IDS,
  MAP_SIZES,
  militaryConfig,
  populationConfig,
  TERRAIN,
  UNITS,
  type BuildingId,
  type CityLevel,
  type CivId,
  type GameSettingsData,
  type Stock,
  type TerrainId,
  type UnitId,
} from '../data';
import { distance, neighbors, type Hex } from './hex';
import { terrainAt, tileIndex } from './map';
import { generateMap, findLandmasses, findStartPositions } from './mapgen';
import { createCity } from './rules/found';
import { updateAllExplored } from './rules/vision';
import type { TurnReport } from './rules/production';
import { createRng, nextInt, seedFromText, shuffle, type Rng } from './rng';

export interface MapState {
  width: number;
  height: number;
  /** Index = row * width + col (offset coordinates, odd-r). */
  tiles: TerrainId[];
}

export type PlayerId = number;

/** The settings of one game (chosen in the start menu). */
export type GameSettings = GameSettingsData;

export interface PlayerState {
  id: PlayerId;
  isHuman: boolean;
  /** AI civilization, null = the human or the passive test-mode enemy. */
  civ: CivId | null;
  /** Human: the typed name ('' = default name); AIs: ''. */
  name: string;
  /** Index into the player colors (0-3). */
  color: number;
  /** false = out of the game (lost its last city). */
  alive: boolean;
  /** Shared stock of the civilization. */
  goods: Stock;
  /** Per tile index: has the player ever seen this tile (fog of war)? */
  explored: boolean[];
  /**
   * News cursor: how many events at the start of `GameState.events` this player has already
   * been shown. Only humans move it (when they end their turn); AIs keep 0.
   */
  eventsSeen: number;
}

/** The passive enemy of test mode: not human, no civilization, never takes a turn. */
export function isPassive(p: PlayerState): boolean {
  return !p.isHuman && p.civ === null;
}

export interface Building {
  id: number;
  type: BuildingId;
  owner: PlayerId;
  hex: Hex;
  /** Paused buildings get no workers and produce nothing. */
  paused: boolean;
  /** Wonders only: working turns done so far (0 when placed). */
  progress?: number;
  /**
   * Watchtowers only: current health when damaged; missing = full health
   * (`militaryConfig.defense.towerHp`).
   */
  hp?: number;
}

export interface City {
  /** Id of its city-center building. */
  id: number;
  owner: PlayerId;
  center: Hex;
  level: CityLevel;
  residents: number;
  /** Creation order of the city (0 = first ever): picks its name from the i18n list. */
  nameIndex: number;
}

/** A multi-turn move order (docs/GAME_DESIGN.md §7, move orders). */
export interface MoveOrder {
  /** Destination tile. */
  to: Hex;
  /** Ids of enemy units already seen during this order; they do not stop it. */
  seenEnemies: number[];
  /**
   * The order was given in full knowledge of enemy fire: its destination lay inside a known fire
   * zone. Such an order is never stopped by fire. Missing = false (older saves).
   */
  intoFire?: boolean;
  /**
   * A city or watchtower shot the unit since it last walked (set by the defense shot, read and
   * cleared by the walk). Missing = false.
   */
  shot?: boolean;
  /**
   * Group orders only: the id shared by all units that march together. They walk at the pace of
   * the slowest and stop together. Missing = the unit walks alone (also older saves).
   */
  group?: number;
  /** Group orders only: the tile the player tapped; `to` is the unit's own spot on or around it. */
  around?: Hex;
  /**
   * Group orders only: ids of the enemy city centers and watchtowers whose fire was known when
   * the order was given. Only other ones stop the army. Missing = none (older saves).
   */
  shooters?: number[];
  /**
   * Group orders only: the army was sent at an enemy (unit or watchtower) the player could see.
   * Such an army does not stop for further enemies near that tile. Missing = false (older saves).
   */
  attack?: true;
  /** Group orders only: a companion has already arrived (for the army's arrival message). */
  matesArrived?: true;
  /** Group orders only: the tiles (map index) at the end of the last turns, to notice loops. */
  trail?: number[];
}

export interface Unit {
  /** From the shared `nextId` counter. */
  id: number;
  type: UnitId;
  owner: PlayerId;
  hex: Hex;
  hp: number;
  /** Movement points left this turn (may be fractional, e.g. 0.5). */
  movesLeft: number;
  /** Moved this turn (for the "first step is always allowed" rule). */
  hasMoved: boolean;
  /** Moved or attacked this turn (acting units do not heal). */
  acted: boolean;
  /** Attacked this turn (one attack per turn). */
  attacked: boolean;
  /** Id of the enemy city whose center the unit stands on to capture it, else null. */
  capturing: number | null;
  /** Active multi-turn move order, or null. */
  order: MoveOrder | null;
  /**
   * Passengers only: id of the transport ship the unit is aboard, else null. A passenger
   * shares the ship's hex and moves with it.
   */
  aboard: number | null;
  /**
   * Settlers only: full turns the settler has stood idle (no order, did not move or act).
   * Counted when its owner ends the turn. Missing = 0, so old saves need no migration.
   */
  idleTurns?: number;
  /**
   * The unit is on guard: it stays put until something happens. `seenEnemies` are the enemy
   * units it already saw when it was told to; they do not wake it. Missing = not on guard.
   */
  guard?: { seenEnemies: number[] };
}

/** A unit ordered in a barracks; it appears at the start of the owner's next turn. */
export interface TrainingOrder {
  barracksId: number;
  unit: UnitId;
  owner: PlayerId;
}

/**
 * What happened (for the turn summary). `seenBy` = the involved players plus every alive
 * player who sees `hex` at that moment (ascending, no duplicates).
 */
export type GameEvent =
  | {
      type: 'attack';
      turn: number;
      attacker: PlayerId;
      defender: PlayerId;
      attackerUnit: UnitId;
      defenderUnit: UnitId;
      /** The defender's tile. */
      hex: Hex;
      damage: number;
      counter: number;
      defenderKilled: boolean;
      attackerKilled: boolean;
      seenBy: PlayerId[];
    }
  | {
      /** A unit attacked an enemy watchtower (no counterattack). */
      type: 'towerAttack';
      turn: number;
      attacker: PlayerId;
      /** The owner of the tower. */
      defender: PlayerId;
      attackerUnit: UnitId;
      /** The tower's tile. */
      hex: Hex;
      damage: number;
      /** The tower collapsed (its land stays with the city). */
      destroyed: boolean;
      seenBy: PlayerId[];
    }
  | {
      /** A city center or watchtower shot at an enemy unit at the start of its owner's turn. */
      type: 'defenseShot';
      turn: number;
      shooter: PlayerId;
      victim: PlayerId;
      source: 'city' | 'tower';
      unit: UnitId;
      /** The target's tile. */
      hex: Hex;
      /** HP the target lost. */
      damage: number;
      killed: boolean;
      seenBy: PlayerId[];
    }
  | {
      type: 'cityCaptured';
      turn: number;
      by: PlayerId;
      from: PlayerId;
      cityId: number;
      hex: Hex;
      seenBy: PlayerId[];
    }
  | {
      type: 'cityFounded';
      turn: number;
      by: PlayerId;
      cityId: number;
      hex: Hex;
      seenBy: PlayerId[];
    }
  | { type: 'eliminated'; turn: number; player: PlayerId; seenBy: PlayerId[] }
  | {
      type: 'wonderStarted' | 'wonderCompleted';
      turn: number;
      player: PlayerId;
      hex: Hex;
      /** All players. */
      seenBy: PlayerId[];
    };

/** How a game ended. `eliminated` = every human is out of the game (no winner). */
export interface GameResult {
  winner: PlayerId | null;
  reason: 'wonder' | 'conquest' | 'points' | 'eliminated';
  turn: number;
}

export interface GameState {
  version: 1;
  seedText: string;
  settings: GameSettings;
  map: MapState;
  rng: Rng;
  /** Current turn, starts at 1. */
  turn: number;
  /** Whose turn it is (humans have the lowest ids, then the AIs). */
  currentPlayer: PlayerId;
  players: PlayerState[];
  /** In build order (lower id = older). */
  buildings: Building[];
  /** Per tile index: is there a road? */
  roads: boolean[];
  /** Per tile index: owning PlayerId, -1 = nobody. */
  territory: number[];
  /** All cities, in creation order (id = id of the city center). */
  cities: City[];
  /** Per tile index: id of the city whose territory it is, -1 = none. */
  tileCity: number[];
  /** All units (ids come from `nextId`). */
  units: Unit[];
  /** Units ordered this turn, waiting to appear. */
  training: TrainingOrder[];
  /** Id of the next building or unit. */
  nextId: number;
  /** Result of the latest production (for the UI). */
  lastReport: TurnReport | null;
  /**
   * Recent events. Each human sees the part after their own `eventsSeen`; events every human
   * has seen are dropped when a human ends the turn.
   */
  events: GameEvent[];
  /** Set once when the game is over; null while it runs. */
  result: GameResult | null;
}

/** The events a player has not seen yet (what happened since their own last turn). */
export function newsOf(state: GameState, player: PlayerId): GameEvent[] {
  const p = state.players.find((q) => q.id === player);
  return state.events.slice(p?.eventsSeen ?? 0);
}

function emptyStock(): Stock {
  const goods = {} as Stock;
  for (const id of GOOD_IDS) goods[id] = 0;
  return goods;
}

/**
 * New game: seed text -> map; the RNG state is the one after generation.
 * `settings` are merged over `gameConfig.defaultSettings`. Humans take the ids 0..H-1, the AIs
 * the ids after them. Test mode (`sandbox`) uses only the first human, ignores `aiCount` and adds
 * the passive enemy instead.
 */
export function createGameState(
  seedText: string,
  options: { sandbox?: boolean; settings?: Partial<GameSettings> } = {},
): GameState {
  const settings: GameSettings = {
    ...gameConfig.defaultSettings,
    ...options.settings,
    victory: { ...gameConfig.defaultSettings.victory, ...options.settings?.victory },
  };
  // 1..maxHumans humans (test mode: one); duplicate or invalid colors become the lowest free one.
  const wanted = settings.humans.length > 0 ? settings.humans : gameConfig.defaultSettings.humans;
  const humanDefs = wanted.slice(0, options.sandbox ? 1 : gameConfig.maxHumans);
  const taken: number[] = [];
  const humans = humanDefs.map((h) => {
    let color = h.color;
    if (
      !Number.isInteger(color) ||
      color < 0 ||
      color >= gameConfig.playerColorCount ||
      taken.includes(color)
    ) {
      color =
        Array.from({ length: gameConfig.playerColorCount }, (_, i) => i).find(
          (c) => !taken.includes(c),
        ) ?? 0;
    }
    taken.push(color);
    return { name: h.name, color };
  });
  settings.humans = humans;
  const humanCount = humans.length;
  const aiCount = options.sandbox
    ? 0
    : Math.max(
        0,
        Math.min(
          gameConfig.maxAiCount,
          gameConfig.maxCivilizations - humanCount,
          Math.floor(settings.aiCount),
        ),
      );
  // The settings keep the number of AIs that really play (e.g. 2 humans + 3 asked = 2).
  settings.aiCount = aiCount;
  const { map, rng } = generateMap(seedFromText(seedText), MAP_SIZES[settings.mapSize]);
  const goods = emptyStock();
  for (const [id, amount] of Object.entries(
    options.sandbox ? economyConfig.sandboxGoods : economyConfig.startGoods,
  )) {
    goods[id as keyof Stock] = amount;
  }
  // Starting city: same RNG as the map generation, so everything depends on the seed only.
  const gameRng = createRng(rng.state);
  const starts = findStartPositions(map, humanCount + aiCount, gameRng);
  const start = starts[0];
  const territory = map.tiles.map(() => -1);
  const state: GameState = {
    version: 1,
    seedText,
    settings,
    map,
    rng: gameRng,
    turn: 1,
    currentPlayer: 0,
    players: humans.map((h, id) => ({
      id,
      isHuman: true,
      civ: null,
      name: h.name,
      color: h.color,
      alive: true,
      // The first human gets the (test-mode aware) start goods; the others the normal ones.
      goods: id === 0 ? goods : { ...emptyStock(), ...economyConfig.startGoods },
      explored: map.tiles.map(() => false),
      eventsSeen: 0,
    })),
    buildings: [],
    roads: map.tiles.map(() => false),
    territory,
    cities: [],
    tileCity: map.tiles.map(() => -1),
    units: [],
    training: [],
    nextId: 1,
    lastReport: null,
    events: [],
    result: null,
  };
  // Start cities of the humans (ids 1.. in order; with one human: building id 1, as always).
  humans.forEach((_, id) => {
    createCity(state, id, starts[id], populationConfig.startResidents);
  });
  if (aiCount > 0) {
    // Which civilizations play: a deterministic shuffle with the state RNG.
    const civs = shuffle(gameRng, [...CIV_IDS]).slice(0, aiCount);
    // Colors: the ones no human took, in ascending order.
    const colors = Array.from({ length: gameConfig.playerColorCount }, (_, i) => i).filter(
      (c) => !taken.includes(c),
    );
    civs.forEach((civ, i) => {
      const id = humanCount + i;
      state.players.push({
        id,
        isHuman: false,
        civ,
        name: '',
        color: colors[i],
        alive: true,
        goods: { ...emptyStock(), ...economyConfig.startGoods },
        explored: map.tiles.map(() => false),
        eventsSeen: 0,
      });
      createCity(state, id, starts[id], populationConfig.startResidents);
    });
  }
  if (options.sandbox) addPassiveEnemy(state, start);
  updateAllExplored(state);
  return state;
}

/**
 * Test mode: a passive civilization (player 1) with one city and two spearmen.
 * Picked with the seeded RNG after the human start, so the human's start stays unchanged.
 */
function addPassiveEnemy(state: GameState, humanCenter: Hex): void {
  const { min, max, preferred } = militaryConfig.sandboxEnemyDistance;
  const walkableNeighbor = (h: Hex) =>
    neighbors(h).find((n) => {
      const t = terrainAt(state.map, n);
      return t !== undefined && TERRAIN[t].moveCost !== null;
    });
  const mainland = (findLandmasses(state.map)[0] ?? []).filter(
    (h) =>
      terrainAt(state.map, h) === 'plains' &&
      state.territory[tileIndex(state.map, h)] === -1 &&
      walkableNeighbor(h) !== undefined,
  );
  let pool = mainland.filter((h) => {
    const d = distance(humanCenter, h);
    return d >= min && d <= max;
  });
  if (pool.length > 0) {
    // Closest to the preferred distance; the RNG breaks ties.
    const best = Math.min(...pool.map((h) => Math.abs(distance(humanCenter, h) - preferred)));
    pool = pool.filter((h) => Math.abs(distance(humanCenter, h) - preferred) === best);
  } else {
    // Fallback: the farthest valid plains tile.
    const far = Math.max(-1, ...mainland.map((h) => distance(humanCenter, h)));
    pool = mainland.filter((h) => distance(humanCenter, h) === far);
  }
  if (pool.length === 0) return;
  const center = pool[nextInt(state.rng, 0, pool.length - 1)];
  const humanColor = state.players[0].color;
  state.players.push({
    id: 1,
    isHuman: false,
    civ: null,
    name: '',
    color: [0, 1, 2, 3].find((c) => c !== humanColor) ?? 0,
    alive: true,
    goods: emptyStock(),
    explored: state.map.tiles.map(() => false),
    eventsSeen: 0,
  });
  createCity(state, 1, center, populationConfig.startResidents);
  const spearman = UNITS.spearman;
  const spots = [center, walkableNeighbor(center) as Hex];
  for (const hex of spots) {
    state.units.push({
      id: state.nextId++,
      type: 'spearman',
      owner: 1,
      hex,
      hp: spearman.hp,
      movesLeft: spearman.movement,
      hasMoved: false,
      acted: false,
      attacked: false,
      capturing: null,
      order: null,
      aboard: null,
    });
  }
}
