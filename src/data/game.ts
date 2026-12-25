// Game setup: civilizations, map sizes and the default game settings (docs/GAME_DESIGN.md, section 10).

// The AI civilizations. With fewer AIs than civilizations, the seed picks which ones play.
export const CIV_IDS = ['athens', 'sparta', 'corinth'] as const;
export type CivId = (typeof CIV_IDS)[number];

// Map sizes in tiles (the start menu offers these three).
export const MAP_SIZES = {
  small: { width: 24, height: 24 },
  normal: { width: 30, height: 30 },
  large: { width: 40, height: 40 },
} as const;
export type MapSize = keyof typeof MAP_SIZES;

// The settings of one game (chosen in the start menu).
export interface GameSettingsData {
  // Number of AI civilizations (0-3).
  aiCount: number;
  mapSize: MapSize;
  // Which ways to win are switched on.
  victory: { points: boolean; wonder: boolean; conquest: boolean };
  // Number of turns of a game, shown as "Turn X / 120".
  turnLimit: number;
  // The human players (1-4), in turn order. Each has a name ('' = the default name) and a
  // color (index 0-3 into the player colors; 0 = Tyrian purple). Colors should differ.
  humans: { name: string; color: number }[];
}

export const gameConfig = {
  defaultSettings: {
    // 0 = no AI: used by tests and test mode (the start menu proposes `menuDefaultAiCount`).
    aiCount: 0,
    mapSize: 'normal',
    victory: { points: true, wonder: true, conquest: true },
    turnLimit: 120,
    humans: [{ name: '', color: 0 }],
  } as GameSettingsData,
  // Number of AI civilizations the start menu proposes.
  menuDefaultAiCount: 2,
  // The most AI civilizations in one game.
  maxAiCount: 3,
  // The most civilizations (humans + AIs together) in one game: the map has 4 fair starts.
  maxCivilizations: 4,
  // The most human players in one game (hot-seat: several people share one device).
  maxHumans: 4,
  // Number of selectable player colors.
  playerColorCount: 4,
  // The most lines of the message at the start of a turn; the rest is counted as "+ 3 more".
  summaryMaxLines: 6,
  // How long that message stays: this long for one line (milliseconds) ...
  summaryBaseMs: 3000,
  // ... plus this long for every further line ...
  summaryMsPerLine: 1000,
  // ... but never longer than this.
  summaryMaxMs: 8000,
} as const;
