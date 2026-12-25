// Game controller: holds the GameState and the interaction mode, wires renderer and UI together.
import { playAiTurns, takeAiTurn } from '../ai';
import { applyAction, type Action } from '../core/actions';
import { distance, hexEquals, type Hex } from '../core/hex';
import { hexAtIndex, terrainAt, tileIndex } from '../core/map';
import { TERRAIN, type TerrainId } from '../data/terrain';
import {
  advanceCheck,
  armyAround,
  attackTargets,
  canJoinArmy,
  type GroupOutcome,
  captureThreats,
  canStrike,
  towerCombatPreview,
  towerHp,
  towerTargets,
  checkFoundCity,
  combatPreview,
  isVisible,
  reachableTiles,
  unitAt,
  assignWorkers,
  economyOverview,
  warnings,
  type Warning,
  passengersOf,
  planMoveOrder,
  fireZone,
  canAfford,
  canTrade,
  cityIdOf,
  cityStats,
  housing,
  buildingCost,
  checkPlacement,
  connectedBuildingIds,
  knownTerritoryGain,
  missingGoods,
  ownerAt,
  planRoad,
  previewProduction,
  revealsNothing,
  roadConnection,
  roadField,
  runProduction,
  territoryGain,
  towerTotals,
  placementStatus,
  validPlacements,
  workersNeeded,
  type BuildingStatus,
  type OrderOutcome,
  type OrderPlan,
} from '../core/rules';
import type { CombatPreview } from '../core/rules/combat';
import {
  newsOf,
  type PlayerId,
  type Building,
  type GameEvent,
  type GameState,
  type Unit,
} from '../core/state';
import { militaryConfig } from '../data';
import { healthText } from './buildingText';
import {
  armyComposition,
  armyCounts,
  armyTitle,
  cannotJoinText,
  groupOrderMessage,
  orderLineChoices,
} from './armyText';
import {
  BUILDING_IDS,
  BUILDINGS,
  CITY_LEVEL_DEFS,
  CITY_LEVELS,
  aiConfig,
  UNITS,
  economyConfig,
  type BuildingId,
  type CityLevel,
  type Goods,
  type Stock,
  type TrainingBuildingId,
  type UnitId,
} from '../data';
import { cityName } from '../i18n/cityNames';
import { en } from '../i18n/en';
import {
  fill,
  formatAdvanced,
  formatAdvanceTo,
  formatAttacked,
  formatBought,
  formatError,
  formatGoods,
  formatMissing,
  formatNotConnected,
  formatRoadTiles,
  formatSold,
  formatTerritoryGain,
} from '../i18n/format';
import { createRenderer, type OrderPath } from '../render/app';
import type { CameraState } from '../render/camera';
import { cameraConfig } from '../render/config';
import {
  freeAreaBesidePanels,
  needsCentering,
  SIDE_PANEL_QUERY,
  sidePanelFreeCenter,
  WIDE_SCREEN_MIN_WIDTH_PX,
  type Rect,
} from './mapView';
import { isStaleEndTurnTap } from './endTurnGuard';
import { foundSpotVerdict } from './settlerSpot';
import { orderWaitingUnits, type CycleCandidate } from './unitCycle';
import { captureAttackText, captureNotice, captureStartText, strikerIds } from './captureText';
import { browserStorage, listSaves, saveGame } from '../save';
import { buildOptionsFor, costWithRoad, needsConnection } from './buildOptions';
import { levelReached } from './buildingText';
import type { CostMap, PlacementMap } from './buildMenu';
import {
  createBottomBar,
  createBuildMenu,
  createConfirmSheet,
  type ConfirmOptions,
  createEconomySheet,
  createWarningSheet,
  warningAction,
  createEndScreen,
  createHandoverScreen,
  createGameMenu,
  createModeBanner,
  createResourceBar,
  createScoresSheet,
  createSeedLabel,
  createTileInfoPanel,
  createToast,
  attackLabel,
  attackLegend,
  civName,
  eventLines,
  formatSaveError,
  perTurnText,
  setArtPlayers,
  aboardState,
  aboardText,
  inUnitCycle,
  orderOutcomeText,
  trainOptions,
  turnSummary,
} from './index';

/** The human to show first: the current player if it is a human, else the first one still in. */
function firstViewer(s: GameState): PlayerId {
  const current = s.players.find((p) => p.id === s.currentPlayer);
  if (current?.isHuman) return current.id;
  return (s.players.find((p) => p.isHuman && p.alive) ?? s.players.find((p) => p.isHuman))?.id ?? 0;
}

/** sessionStorage key: the in-game Load asks the next page load to open this slot directly. */
export const BOOT_INTENT_KEY = 'poleis.boot';

/** How long the "Capturing {city}!" toast stays. */
const CAPTURE_TOAST_MS = 5000;

type Mode =
  | { kind: 'idle' }
  | { kind: 'placing'; building: BuildingId }
  | { kind: 'roadStart' }
  | { kind: 'roadEnd'; from: Hex }
  | { kind: 'unit'; unitId: number }
  | { kind: 'army'; unitIds: number[] };

/** Dev/test options from the URL: `reveal` = no fog (display only), `watch` = an AI plays the human too. */
export interface GameOptions {
  reveal?: boolean;
  watch?: boolean;
}

/** Creates the renderer and all UI components and runs the interaction. Rejects on renderer errors. */
export async function createGame(
  appContainer: HTMLElement,
  uiContainer: HTMLElement,
  initialState: GameState,
  testMode = false,
  options: GameOptions = {},
): Promise<void> {
  const watch = options.watch === true;
  const reveal = watch || options.reveal === true;
  let state = initialState;
  // The human whose turn it is and whose land, fog and goods the screen shows. Single player: 0.
  let viewer: PlayerId = firstViewer(state);
  setArtPlayers(state.players, viewer);
  let mode: Mode = { kind: 'idle' };
  let selected: Hex | null = null;
  let statuses: Record<number, BuildingStatus> = {};
  let menuOpen = false;
  // A unit stands on the selected building tile and the player asked for the building panel.
  let preferBuilding = false;
  // States before the player's last moves (newest last). Only moves that revealed nothing new are
  // kept; every other action, ending the turn or loading clears the stack.
  // `undo` = the unit that moved, or the units of an army order.
  const undoStack: { before: GameState; undo: number | number[] }[] = [];

  // Seed label first: later elements stack above it.
  createSeedLabel(uiContainer, state.seedText, testMode, watch);

  // Unit drag & drop: the unit being dragged (null = no drag)
  let dragUnitId: number | null = null;
  // Hex last planned for during the drag (re-plan only when it changes) and its order preview.
  let dragHoverHex: Hex | null = null;
  let dragPreview: { unitId: number; plan: OrderPlan } | null = null;
  const renderer = await createRenderer(appContainer, state, (h) => onTileTap(h), {
    onStart: (h, sx, sy) => startUnitDrag(h, sx, sy),
    onMove: (h, sx, sy) => moveUnitDrag(h, sx, sy),
    onEnd: (h) => endUnitDrag(h),
    onCancel: () => cancelUnitDrag(),
  });
  renderer.setRevealAll(reveal);
  const toast = createToast(uiContainer);
  const resourceBar = createResourceBar(uiContainer, {
    onMenu: () => {
      if (!closeNotice()) return;
      resetToIdle();
      closeSheets();
      gameMenu.open();
    },
    onOverview: () => {
      if (!closeNotice()) return;
      resetToIdle();
      closeSheets();
      economySheet.open(economyOverview(state, viewer));
    },
  });
  const economySheet = createEconomySheet(uiContainer, {
    onAdjust: (building, delta) => {
      commit({ type: 'adjustActive', building, delta });
    },
  });
  const warningSheet = createWarningSheet(uiContainer, {
    civName: (id) => civName(state, id),
    hasMarket: () => canTrade(state, viewer),
    onPick: (w) => {
      if (state.result) return;
      const action = warningAction(w);
      resetToIdle();
      if (action.kind === 'build') toggleBuildMenu();
      else if (action.kind === 'place') {
        // Straight to placing (a house for a full city) on that city's free tiles only.
        const id = action.building;
        const spots = validPlacements(state, viewer, id).filter(
          (h) => state.tileCity[tileIndex(state.map, h)] === action.cityId,
        );
        const city = state.cities.find((c) => c.id === action.cityId);
        if (spots.length === 0) {
          toast.show(
            fill(en.warnings.noSpot, {
              city: city ? cityName(city.nameIndex) : en.cityPanel.fallbackName,
            }),
            'error',
          );
          toggleBuildMenu();
        } else if (canAfford(stockOf(state), buildingCost(state, viewer, id)))
          startPlacing(id, spots);
        else toggleBuildMenu();
      } else if (action.kind === 'unit') {
        const unit = state.units.find((u) => u.id === action.unitId && u.owner === viewer);
        if (unit) enterUnitMode(unit);
      } else if (action.kind === 'overview') {
        closeSheets();
        economySheet.open(economyOverview(state, viewer));
      } else {
        // The first building without a road: select the BUILDING (not a unit on it) and show it.
        selected = action.hex;
        preferBuilding = true;
        renderer.selectTile(action.hex);
        showPanel();
        centerAbovePanel(action.hex);
      }
    },
  });
  let currentWarnings: Warning[] = [];
  const scoresSheet = createScoresSheet(uiContainer);
  const banner = createModeBanner(uiContainer, () => resetToIdle());
  const confirm = createConfirmSheet(uiContainer);
  const storage = browserStorage();
  const goToMainMenu = (): void => window.location.assign(window.location.pathname);
  const gameMenu = createGameMenu(uiContainer, {
    confirm,
    getSaves: () => listSaves(storage),
    onScores: () => {
      closeSheets();
      scoresSheet.open(state, viewer);
    },
    onSave: (slot) => {
      const result = saveGame(storage, slot, state);
      if (result.ok) toast.show(fill(en.gameMenu.saved, { n: slot }));
      else toast.show(formatSaveError(result.error), 'error');
    },
    onLoad: (slot) => {
      // Reloading the page is the simplest way to get a clean renderer and UI for the loaded game.
      try {
        window.sessionStorage.setItem(BOOT_INTENT_KEY, JSON.stringify({ load: slot }));
      } catch {
        toast.show(formatSaveError('unavailable'), 'error');
        return;
      }
      window.location.reload();
    },
    onMainMenu: goToMainMenu,
  });
  let endScreenShown = false;
  const endScreen = createEndScreen(uiContainer, {
    onNewGame: goToMainMenu,
    onLookAtMap: () => {},
  });
  // Hot-seat: the cover between two humans' turns (several humans, not in watch mode).
  const handover = createHandoverScreen(uiContainer, { onStart: () => announceTurn() });
  // UI-only memory per human: their camera and how things stood when they ended their turn.
  const cameras = new Map<PlayerId, CameraState>();
  const turnSnapshots = new Map<PlayerId, { ready: Set<number>; units: Set<number> }>();
  const panel = createTileInfoPanel(uiContainer, () => {
    if (mode.kind === 'unit' || mode.kind === 'army') {
      resetToIdle();
      return;
    }
    selected = null;
    renderer.selectTile(null);
  });
  const menu = createBuildMenu(uiContainer, {
    onPick: (id) => startPlacing(id),
    onRoad: () => startRoadFlow(),
    onClose: () => {
      menuOpen = false;
      if (mode.kind === 'idle') bottomBar.setMode('idle');
    },
  });
  const bottomBar = createBottomBar(uiContainer, {
    onBuild: () => {
      if (closeNotice()) toggleBuildMenu();
    },
    onUndo: () => {
      closeSheets();
      undo();
    },
    onUnits: () => {
      if (state.result || !closeNotice()) return;
      closeSheets();
      selectNextUnit();
    },
    onWarnings: () => {
      if (state.result || !closeNotice()) return;
      if (warningSheet.isOpen()) {
        warningSheet.close();
        return;
      }
      resetToIdle();
      closeSheets();
      warningSheet.open(currentWarnings);
    },
    onEndTurn: (tapTime) => {
      // Taps made while a turn was running arrive queued afterwards: ignore them. Also ignore
      // End turn while the city-lost notice waits for its OK.
      if (confirm.isStickyOpen()) return;
      // Watch mode: the button only pauses/resumes, so a queued tap is harmless.
      if (watch && !state.result) {
        resetToIdle();
        toggleWatchPause();
        return;
      }
      if (turnRunning || isStaleEndTurnTap(tapTime, turnFinishedAt)) return;
      resetToIdle();
      if (state.result) {
        endScreen.show(state, endViewer());
        return;
      }
      endTurn();
    },
  });

  // Watch mode: an AI plays player 0 and the turns run by themselves; End turn pauses/resumes.
  let watchPaused = false;
  let watchTimer: number | undefined;
  function toggleWatchPause(): void {
    watchPaused = !watchPaused;
    toast.show(watchPaused ? en.watchPaused : en.watchRunning);
  }
  function startWatch(): void {
    watchTimer = window.setInterval(() => {
      if (watchPaused) return;
      if (state.result) {
        window.clearInterval(watchTimer);
        return;
      }
      state = takeAiTurn(state, viewer);
      undoStack.length = 0;
      endTurn();
    }, aiConfig.watchIntervalMs);
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mode.kind !== 'idle') resetToIdle();
  });

  /** Whose result the end screen shows: the winner if a human won, else the current viewer. */
  function endViewer(): PlayerId {
    const winner = state.result?.winner;
    const won = state.players.find((p) => p.id === winner && p.isHuman);
    return won ? won.id : viewer;
  }

  function stockOf(s: GameState): Stock {
    const player = s.players.find((p) => p.id === viewer);
    if (!player) throw new Error('Player 0 missing');
    return player.goods;
  }

  function highestLevel(s: GameState): CityLevel {
    let best = 0;
    for (const c of s.cities) {
      if (c.owner === viewer) best = Math.max(best, CITY_LEVELS.indexOf(c.level));
    }
    return CITY_LEVELS[best];
  }

  /** Ids of the player's cities that can advance right now. */
  function readyCities(s: GameState): Set<number> {
    const ready = new Set<number>();
    const production = previewProduction(s, viewer);
    for (const c of s.cities) {
      if (c.owner === viewer && advanceCheck(s, c.id, production)?.canAdvance) ready.add(c.id);
    }
    return ready;
  }

  /** The viewer's own units (ids), the base for "new units" in the turn summary. */
  function ownUnitIds(): Set<number> {
    return new Set(ownUnits().map((u) => u.id));
  }

  /** true while a turn is being processed; `turnFinishedAt` = when the last one was done. */
  let turnRunning = false;
  let turnFinishedAt: number | null = null;

  /** Ends the turn and shows one toast with the news of the turn (or the handover screen). */
  function endTurn(): void {
    if (turnRunning) return;
    turnRunning = true;
    try {
      runEndTurn();
    } finally {
      turnRunning = false;
      turnFinishedAt = performance.now();
    }
  }

  function runEndTurn(): void {
    // Remembered per human: what "new" means in the summary at the start of their next turn.
    const ended = viewer;
    const snapshot = { ready: readyCities(state), units: ownUnitIds() };
    if (!commit({ type: 'endTurn' })) return;
    // The last message of the old turn must not stay when the new turn has no news.
    toast.hide();
    turnSnapshots.set(ended, snapshot);
    // The AI civilizations take their turns (instantly) until it is a human's turn again.
    state = playAiTurns(state);
    const next = state.currentPlayer;
    const nextIsOtherHuman =
      !watch &&
      !state.result &&
      next !== viewer &&
      state.players.some((p) => p.id === next && p.isHuman);
    if (nextIsOtherHuman) {
      handOver(next);
      autosave();
      return;
    }
    refresh();
    autosave();
    // Watch mode: no turn-summary toasts (they would pile up every second).
    if (watch) return;
    announceTurn();
  }

  /** The news and the summary of the viewer's turn that is starting, then the lost-city notice. */
  function announceTurn(): void {
    // News from the rivals' turns plus the player's own report; turnSummary sorts and shortens.
    const news = eventLines(state, viewer);
    let context: Parameters<typeof turnSummary>[1] = { news };
    const report = state.result ? null : state.lastReport;
    if (report) {
      // Without a snapshot (a game just started or loaded) nothing counts as new.
      const readyBefore = turnSnapshots.get(viewer)?.ready ?? readyCities(state);
      const unitsBefore = turnSnapshots.get(viewer)?.units ?? ownUnitIds();
      const canAdvance: Record<number, CityLevel> = {};
      const production = previewProduction(state, viewer);
      for (const c of state.cities) {
        if (c.owner !== viewer) continue;
        const check = advanceCheck(state, c.id, production);
        if (!check) continue;
        if (check.to && check.canAdvance && !readyBefore.has(c.id)) canAdvance[c.id] = check.to;
      }
      const spawnedUnits = ownUnits()
        .filter((u) => !unitsBefore.has(u.id))
        .map((u) => u.type);
      const cityNames: Record<number, string> = {};
      for (const c of state.cities) cityNames[c.id] = cityName(c.nameIndex);
      const capturing = ownUnits().flatMap((u) =>
        u.capturing === null
          ? []
          : [{ unitId: u.id, unitType: u.type, city: cityLabel(u.capturing) }],
      );
      context = { news, canAdvance, spawnedUnits, cityNames, capturing };
    }
    const lines = turnSummary(report, context);
    // One sheet for both notices: lost cities first, then the cities being captured.
    showLostCities(showCaptureThreats);
    if (lines.length > 0) toast.showLines(lines);
  }

  /** The screen the viewer saw last: camera restored, or the first city the first time. */
  function restoreCamera(): void {
    const saved = cameras.get(viewer);
    if (saved) {
      renderer.setCamera(saved);
      return;
    }
    const home = state.buildings.find((b) => b.type === 'cityCenter' && b.owner === viewer);
    if (home) renderer.centerOn(home.hex);
  }

  /**
   * Passes the device to the human `next`: the previous viewer's screen is put away (camera kept),
   * the map is redrawn from the new viewer's side (fog!) and the cover goes up. The map under it
   * is ready; the news come when the new player taps Start turn.
   */
  function handOver(next: PlayerId): void {
    cameras.set(viewer, renderer.getCamera());
    cancelUnitDrag();
    resetToIdle();
    confirm.hide();
    toast.hide();
    undoStack.length = 0;
    viewer = next;
    setArtPlayers(state.players, viewer);
    refresh();
    restoreCamera();
    handover.show(state, viewer);
  }

  /**
   * Own cities captured during the rivals' turns: ONE notice that must be dismissed (OK), for all
   * cities lost this round. Not after the game is over (the end screen handles that).
   * `then` runs after the notice is closed, or at once if there is none.
   */
  function showLostCities(then: () => void): void {
    if (state.result) return;
    const lost = newsOf(state, viewer).filter(
      (e): e is Extract<GameEvent, { type: 'cityCaptured' }> =>
        e.type === 'cityCaptured' && e.from === viewer,
    );
    if (lost.length === 0) {
      then();
      return;
    }
    const describe = (e: (typeof lost)[number]) => {
      const city = state.cities.find((c) => c.id === e.cityId);
      return {
        civ: civName(state, e.by),
        city: city ? cityName(city.nameIndex) : en.cityPanel.fallbackName,
      };
    };
    // A plain notice: OK (or a tap that cancels it) just closes it; it is sticky against resets.
    const done = then;
    panel.hide();
    if (lost.length === 1) {
      const values = describe(lost[0]);
      confirm.show({
        title: fill(en.events.cityLostTitle, values),
        lines: [fill(en.events.cityLostDetail, values)],
        confirmLabel: en.events.cityLostOk,
        hideCancel: true,
        sticky: true,
        onConfirm: done,
        onCancel: done,
      });
      return;
    }
    confirm.show({
      title: fill(en.events.citiesLostTitle, { n: lost.length }),
      lines: lost.map((e) => fill(en.events.citiesLostLine, describe(e))),
      confirmLabel: en.events.cityLostOk,
      hideCancel: true,
      sticky: true,
      onConfirm: done,
      onCancel: done,
    });
  }

  /**
   * Own cities that are being captured: a notice that End turn waits for (like the city-lost
   * one). Its second button leads to the first of these cities.
   */
  function showCaptureThreats(): void {
    if (state.result || watch) return;
    const threats = captureThreats(state, viewer);
    if (threats.length === 0) return;
    const notice = captureNotice(
      threats.map(({ city, unit }) => ({
        civ: civName(state, unit.owner),
        city: cityName(city.nameIndex),
        unit: unit.type,
        reach: strikerIds(state, viewer, unit.id).length,
      })),
    );
    const cityId = threats[0].city.id;
    panel.hide();
    confirm.show({
      title: notice.title,
      lines: notice.lines,
      confirmLabel: en.capture.ok,
      hideCancel: true,
      sticky: true,
      alt: { label: notice.goLabel, onConfirm: () => goToThreatenedCity(cityId) },
      onConfirm: () => {},
      onCancel: () => {},
    });
  }

  /**
   * The player does something else while a notice (city lost, city being captured) is open: it
   * counts as read. Otherwise the next panel would cover it and End turn would wait for it unseen.
   * Returns false if closing it opened the next notice: then the action must not go on.
   */
  function closeNotice(): boolean {
    if (confirm.isStickyOpen()) confirm.cancel();
    return !confirm.isStickyOpen();
  }

  /** Camera on the city; selects the best unit that can strike the capturer, else the city tile. */
  function goToThreatenedCity(cityId: number): void {
    const city = state.cities.find((c) => c.id === cityId);
    if (!city || state.result) return;
    resetToIdle();
    const threat = captureThreats(state, viewer).find((t) => t.city.id === cityId);
    const strikers = threat
      ? waitingCandidates().filter((c) => canStrike(state, c.id, threat.unit.id))
      : [];
    // Nobody waiting can help: a unit on a move order may (attacking ends its order).
    const id =
      orderWaitingUnits(strikers)[0] ??
      (threat ? strikerIds(state, viewer, threat.unit.id)[0] : undefined);
    const unit = ownUnits().find((u) => u.id === id);
    if (unit) {
      enterUnitMode(unit, false);
    } else {
      selected = city.center;
      renderer.selectTile(city.center);
      showPanel();
    }
    centerAbovePanel(city.center, true);
  }

  let autosaveFailureShown = false;
  /** Saves the game to the autosave slot; a failure is reported once per session and never blocks play. */
  function autosave(): void {
    // Test mode (sandbox) never touches the real autosave.
    if (testMode || watch) return;
    const result = saveGame(storage, 'auto', state);
    if (!result.ok && !autosaveFailureShown) {
      autosaveFailureShown = true;
      toast.show(formatSaveError(result.error), 'error');
    }
  }

  /** Opens the build menu; a second call cancels whatever it started (menu, placing, road). */
  function toggleBuildMenu(): void {
    closeSheets();
    // A second tap on Build cancels whatever it started: the menu, placing or a road.
    if (
      menuOpen ||
      mode.kind === 'placing' ||
      mode.kind === 'roadStart' ||
      mode.kind === 'roadEnd'
    ) {
      resetToIdle();
      return;
    }
    resetToIdle();
    panel.hide();
    menuOpen = true;
    bottomBar.setMode('build');
    menu.open(
      stockOf(state),
      highestLevel(state),
      towerTotals(state, viewer),
      menuPlacement(highestLevel(state)),
      menuCosts(),
    );
  }

  /** Closes the overview, the warning list, the scores and the game menu (one sheet at a time). */
  function closeSheets(): void {
    economySheet.close();
    warningSheet.close();
    scoresSheet.close();
    gameMenu.close();
  }

  /** Back to idle: no mode, highlights, preview, banner, sheets, menu or selection. */
  function resetToIdle(): void {
    mode = { kind: 'idle' };
    menuOpen = false;
    menu.close();
    closeSheets();
    confirm.hideUnlessSticky();
    banner.hide();
    renderer.setHighlights([]);
    showFireZone(null);
    renderer.setAttackTargets([]);
    renderer.setPathPreview(null);
    bottomBar.setMode('idle');
    selected = null;
    preferBuilding = false;
    renderer.selectTile(null);
    renderer.setArmy([]);
    panel.hide();
    clearDragPreview();
    showOrderPaths();
  }

  /** Residents and housing summed over the player's cities. */
  function people(): { residents: number; housing: number } {
    let residents = 0;
    let housingSum = 0;
    for (const c of state.cities) {
      if (c.owner !== viewer) continue;
      residents += c.residents;
      housingSum += housing(state, c.id);
    }
    return { residents, housing: housingSum };
  }

  /** Net change per turn of each good, as of the last refresh (the marketplace list reads it). */
  let lastForecast: Goods = {};

  function refresh(): void {
    statuses = {};
    const production = previewProduction(state, viewer);
    for (const report of production.buildings) {
      statuses[report.buildingId] = report.status;
    }
    renderer.setState(state, statuses, viewer);
    const overview = economyOverview(state, viewer);
    // Forecast per good (the same numbers as the overview sheet).
    const forecast: Goods = {};
    for (const flow of overview.goods) forecast[flow.good] = flow.net;
    lastForecast = forecast;
    resourceBar.update(stockOf(state), forecast, people(), overview.workers);
    if (economySheet.isOpen()) economySheet.open(overview);
    currentWarnings = warnings(state, viewer, { overview, production });
    bottomBar.setWarnings(currentWarnings.length);
    if (warningSheet.isOpen()) {
      if (currentWarnings.length > 0) warningSheet.open(currentWarnings);
      else warningSheet.close();
    }
    const turnLimit = state.settings.victory.points ? state.settings.turnLimit : null;
    bottomBar.setTurn(state.turn, turnLimit);
    resourceBar.setTurn(state.turn, turnLimit);
    bottomBar.setGameOver(state.result !== null);
    if (state.result && !endScreenShown) {
      endScreenShown = true;
      endScreen.show(state, endViewer());
    }
    bottomBar.setUnitsEnabled(ownUnits().length > 0);
    bottomBar.setUndoEnabled(undoStack.length > 0 && !watch);
    if (mode.kind === 'idle') showPanel();
    else if (mode.kind === 'unit') refreshUnitMode();
    else if (mode.kind === 'army') refreshArmyMode();
    showOrderPaths();
  }

  /**
   * Applies an action; on success stores the state and refreshes, otherwise shows the error.
   * `undoable`: the action is a move of this unit (or army) that can be taken back, provided it
   * revealed nothing new. Every other action clears the undo stack.
   */
  /** How the first walk of the last accepted move order ended (set by `commit`). */
  let lastOrderOutcome: OrderOutcome | undefined;
  let lastGroupOutcome: GroupOutcome | undefined;

  function commit(action: Action, undoable?: number | number[]): boolean {
    const before = state;
    const result = applyAction(state, action);
    if (!result.ok) {
      toast.show(formatError(result.error), 'error');
      return false;
    }
    lastOrderOutcome = result.orderOutcome;
    lastGroupOutcome = result.groupOutcome;
    state = result.state;
    if (undoable !== undefined && revealsNothing(before, state, viewer)) {
      undoStack.push({ before, undo: undoable });
    } else {
      undoStack.length = 0;
    }
    refresh();
    return true;
  }

  /** Undo: takes back the last move (the state before it comes back, no action is applied). */
  function undo(): void {
    const entry = undoStack.pop();
    if (!entry || state.result || watch) return;
    resetToIdle();
    state = entry.before;
    refresh();
    if (Array.isArray(entry.undo)) {
      enterArmyMode(entry.undo);
    } else {
      const unit = ownUnits().find((u) => u.id === entry.undo);
      if (unit) enterUnitMode(unit);
    }
    toast.show(en.ui.undone);
  }

  function buildingAt(h: Hex): GameState['buildings'][number] | undefined {
    return state.buildings.find((b) => b.owner === viewer && hexEquals(b.hex, h));
  }

  function hasRoad(h: Hex): boolean {
    const i = tileIndex(state.map, h);
    return i >= 0 && state.roads[i] === true;
  }

  /** Shows the panel for the selected tile (or hides it if nothing is selected). */
  function showPanel(): void {
    if (!selected) {
      panel.hide();
      return;
    }
    const hex = selected;
    const terrain = terrainAt(state.map, hex);
    if (!terrain) {
      panel.hide();
      return;
    }
    const unit = unitAt(state, hex);
    if (unit && unit.owner === viewer && !preferBuilding) {
      showUnitPanel(unit);
      return;
    }
    if (unit && unit.owner !== viewer && isVisible(state, viewer, hex)) {
      showUnitPanel(unit);
      return;
    }
    const building = buildingAt(hex);
    if (building?.type === 'cityCenter') {
      const cityId = cityIdOf(state, building);
      const city = state.cities.find((c) => c.id === cityId);
      const production = previewProduction(state, viewer);
      const check = advanceCheck(state, cityId, production);
      if (city && check) {
        // Residents eat after this turn's production, so judge food, needs and taxes
        // against the stock as it will be after production (a copy – the real state stays).
        const afterProduction = structuredClone(state);
        runProduction(afterProduction, viewer);
        panel.showCity({
          hex,
          terrain,
          name: cityName(city.nameIndex),
          level: city.level,
          train: trainInfo(building),
          stats: cityStats(afterProduction, cityId, production),
          check,
          landGain: check.to
            ? knownTerritoryGain(
                state,
                viewer,
                city.center,
                CITY_LEVEL_DEFS[check.to].territoryRadius,
              ).length
            : undefined,
          stock: stockOf(afterProduction),
          onAdvance: check.to ? () => askAdvance(cityId) : undefined,
        });
        return;
      }
    }
    if (building) {
      const assigned = assignWorkers(state, viewer, connectedBuildingIds(state, viewer));
      panel.showBuilding({
        hex,
        terrain,
        type: building.type,
        status: statuses[building.id] ?? { kind: 'noProduction' },
        workers: { assigned: assigned[building.id] ?? 0, needed: workersNeeded(building) },
        health:
          building.type === 'borderTower'
            ? { hp: towerHp(building), max: militaryConfig.defense.towerHp }
            : undefined,
        paused: building.paused,
        onTogglePause: () => {
          const name = en.buildings[building.type];
          if (commit({ type: 'togglePause', hex })) {
            toast.show(
              fill(building.paused ? en.flow.resumed : en.flow.paused, { building: name }),
            );
          }
        },
        trade:
          building.type === 'marketplace'
            ? {
                enabled: canTrade(state, viewer),
                stock: stockOf(state),
                nets: lastForecast,
                onSell: (good, lots) => {
                  const { sellAmount, sellPrice } = economyConfig.market;
                  if (commit({ type: 'trade', good, direction: 'sell', lots })) {
                    toast.show(formatSold(good, sellAmount * lots, sellPrice * lots));
                  }
                },
                onBuy: (good, lots) => {
                  if (commit({ type: 'trade', good, direction: 'buy', lots })) {
                    toast.show(formatBought(good, lots, economyConfig.market.buyPrice * lots));
                  }
                },
              }
            : undefined,
        connect: connectInfo(building),
        train:
          building.type === 'barracks' || building.type === 'harbor'
            ? trainInfo(building)
            : undefined,
        onDemolish:
          building.type === 'cityCenter' || building.type === 'wonder'
            ? undefined
            : () =>
                askDemolish(
                  fill(en.flow.demolishConfirmTitle, { building: en.buildings[building.type] }),
                  fill(en.flow.demolished, { building: en.buildings[building.type] }),
                  hex,
                ),
      });
    } else if (hasRoad(hex)) {
      panel.showRoad({
        hex,
        terrain,
        onDemolish: () =>
          askDemolish(en.flow.roadDemolishConfirmTitle, en.flow.roadDemolished, hex),
      });
    } else {
      showEmptyTile(hex, terrain);
    }
  }

  /** Spot check for every unlocked building (the build menu greys out dead ends). */
  function menuPlacement(level: CityLevel): PlacementMap {
    const map: PlacementMap = {};
    // Can a watchtower really be placed? Asked once, not per entry.
    const towerCanHelp =
      towerTotals(state, viewer).hasRoom && placementStatus(state, viewer, 'borderTower', false).ok;
    for (const id of BUILDING_IDS) {
      const def = BUILDINGS[id];
      if (!def.playerCanBuild || !levelReached(level, def.minLevel)) continue;
      map[id] = placementStatus(state, viewer, id, towerCanHelp);
    }
    return map;
  }

  /** What the next building of each type costs the player (the menu has no state). */
  function menuCosts(): CostMap {
    const map: CostMap = {};
    for (const id of BUILDING_IDS) map[id] = buildingCost(state, viewer, id);
    return map;
  }

  /** The connected tile where a new road from `hex` would end (null: connected already or no way). */
  function roadTargetFrom(hex: Hex): Hex | null {
    return roadConnection(state, roadField(state, viewer), hex)?.target ?? null;
  }

  /** Builds a building, then the cheapest road from it to the network. */
  function buildWithRoad(id: BuildingId, hex: Hex): boolean {
    if (!commit({ type: 'build', building: id, hex })) return false;
    const target = roadTargetFrom(hex);
    if (target && !commit({ type: 'buildRoad', from: hex, to: target })) return true;
    toast.show(fill(en.flow.builtWithRoad, { building: en.buildings[id] }));
    return true;
  }

  /** "Connect with road": the cheapest road from an unconnected building to the network. */
  function connectInfo(
    building: GameState['buildings'][number],
  ): { cost: Goods; ok: boolean; reason?: string; onConnect(): void } | undefined {
    if (statuses[building.id]?.kind !== 'notConnected') return undefined;
    const target = roadTargetFrom(building.hex);
    if (!target) return undefined;
    const planned = planRoad(state, viewer, building.hex, target);
    if (!planned.ok || planned.plan.newTiles.length === 0) return undefined;
    const { cost } = planned.plan;
    const stock = stockOf(state);
    const ok = canAfford(stock, cost);
    return {
      cost,
      ok,
      reason: ok ? undefined : formatMissing(missingGoods(stock, cost)),
      onConnect: () => {
        if (commit({ type: 'buildRoad', from: building.hex, to: target })) {
          toast.show(en.flow.roadBuilt);
        }
      },
    };
  }

  function ownUnits(): Unit[] {
    return state.units.filter((u) => u.owner === viewer);
  }

  function isExplored(h: Hex): boolean {
    const i = tileIndex(state.map, h);
    const player = state.players.find((p) => p.id === viewer);
    return i >= 0 && player?.explored[i] === true;
  }

  /** Training list of a barracks, harbor or city center (settlers), from its city's level, residents and the player's goods. */
  function trainInfo(building: GameState['buildings'][number]): {
    options: ReturnType<typeof trainOptions>;
    pending: UnitId | null;
    building: TrainingBuildingId;
    onTrain(id: UnitId): void;
  } {
    const city = state.cities.find((c) => c.id === cityIdOf(state, building));
    const trainBuildingId: TrainingBuildingId =
      building.type === 'harbor'
        ? 'harbor'
        : building.type === 'cityCenter'
          ? 'cityCenter'
          : 'barracks';
    return {
      options: trainOptions({
        cityLevel: city?.level ?? 'settlement',
        residents: city?.residents ?? 0,
        stock: stockOf(state),
        building: trainBuildingId,
      }),
      pending: state.training.find((t) => t.barracksId === building.id)?.unit ?? null,
      building: trainBuildingId,
      onTrain: (id) => {
        if (commit({ type: 'train', barracksId: building.id, unit: id })) {
          toast.show(fill(en.flow.trainOrdered, { unit: en.units[id] }));
        }
      },
    };
  }

  /** Unit panel; own settlers get the "Found city here" button. */
  function showUnitPanel(unit: Unit): void {
    const terrain = terrainAt(state.map, unit.hex);
    if (!terrain) return;
    const own = unit.owner === viewer;
    let found: { ok: boolean; reason?: string; onFound(): void } | undefined;
    if (own && unit.type === 'settler') {
      const error = checkFoundCity(state, viewer, unit.id);
      found = {
        ok: error === null,
        reason: error ? formatError(error) : undefined,
        onFound: () => foundHere(unit),
      };
    }
    // An own unit on an own building: a button opens the building (the same as a second tap).
    const here = own && unit.aboard === null ? buildingAt(unit.hex) : undefined;
    const openBuilding =
      here && here.owner === viewer
        ? {
            type: here.type,
            name: en.buildings[here.type],
            onOpen: () => {
              leaveUnitMode();
              preferBuilding = true;
              showPanel();
              centerAbovePanel(unit.hex);
            },
          }
        : undefined;
    const cap = UNITS[unit.type].capacity;
    const ship = unit.aboard === null ? null : state.units.find((u) => u.id === unit.aboard);
    panel.showUnit({
      legend:
        own && mode.kind === 'unit' && mode.unitId === unit.id
          ? (attackLegend(attackPreviews(unit).map((t) => t.preview)) ?? undefined)
          : undefined,
      hex: unit.hex,
      terrain,
      unit,
      own,
      // Cargo is only shown for own ships
      cargo:
        own && cap > 0
          ? {
              capacity: cap,
              passengers: passengersOf(state, unit.id),
              onSelect: (id) => selectPassenger(id),
            }
          : undefined,
      aboard:
        own && ship
          ? {
              state: aboardState(unit, landingTiles(unit)),
              onShip: () => enterUnitMode(ship),
            }
          : undefined,
      hasTargets: own && visibleTargets(unit).length > 0,
      capturing: capturedCityName(unit),
      openBuilding,
      found,
      order: own && unit.order ? orderInfo(unit) : null,
      army: armyButton(unit),
      guard: guardButton(unit),
    });
  }

  /** "Army · n" for an own land unit that has others around it. */
  function armyButton(unit: Unit): { count: number; onArmy(): void } | undefined {
    if (!canJoinArmy(state, viewer, unit.id)) return undefined;
    const ids = armyAround(state, unit.id);
    if (ids.length < 2) return undefined;
    return { count: ids.length, onArmy: () => enterArmyMode(ids, unit.hex) };
  }

  /** "Guard" / "End guard" for own units that are not aboard and not capturing. */
  function guardButton(unit: Unit): { on: boolean; onToggle(): void } | undefined {
    if (unit.owner !== viewer || unit.aboard !== null || unit.capturing !== null) return undefined;
    const on = unit.guard !== undefined;
    return {
      on,
      onToggle: () => {
        if (!commit({ type: 'setGuard', unitId: unit.id, on: !on }) || on) return;
        resetToIdle();
        toast.show(fill(en.unitText.guardSet, { unit: en.units[unit.type] }));
      },
    };
  }

  /** Picks an army: gold outlines and the small panel. `lead`: the tapped unit's tile. */
  function enterArmyMode(unitIds: number[], lead?: Hex): void {
    resetToIdle();
    mode = { kind: 'army', unitIds };
    refreshArmyMode();
    showOrderPaths();
    if (lead) centerAbovePanel(lead);
  }

  function refreshArmyMode(): void {
    if (mode.kind !== 'army') return;
    const ids = mode.unitIds.filter((id) => canJoinArmy(state, viewer, id));
    const units = ownUnits().filter((u) => ids.includes(u.id));
    if (units.length === 0) {
      resetToIdle();
      return;
    }
    mode = { kind: 'army', unitIds: ids };
    showFireZone(units[0]);
    renderer.setArmy(units.map((u) => u.hex));
    const types = units.map((u) => u.type);
    panel.showArmy({
      title: armyTitle(units.length),
      composition: armyComposition(types),
      unit: armyCounts(types)[0].type,
    });
  }

  /** A tap while an army is picked: add or remove an own unit, anywhere else = march there. */
  function tapArmyMode(unitIds: number[], hex: Hex | null): void {
    if (!hex) return;
    const unit = unitAt(state, hex);
    if (!unit || unit.owner !== viewer) {
      commitArmyOrder(unitIds, hex);
    } else if (!canJoinArmy(state, viewer, unit.id)) {
      toast.show(cannotJoinText(unit), 'error');
    } else {
      const ids = unitIds.includes(unit.id)
        ? unitIds.filter((id) => id !== unit.id)
        : [...unitIds, unit.id];
      mode = { kind: 'army', unitIds: ids };
      refreshArmyMode();
      showOrderPaths();
    }
  }

  /** Orders the whole army to `hex` at once (no confirmation); armies never attack by themselves. */
  function commitArmyOrder(unitIds: number[], hex: Hex): void {
    const attackTarget =
      state.units.some(
        (u) => u.owner !== viewer && hexEquals(u.hex, hex) && isVisible(state, viewer, hex),
      ) ||
      (isExplored(hex) &&
        state.buildings.some(
          (b) =>
            b.owner !== viewer &&
            hexEquals(b.hex, hex) &&
            (b.type === 'borderTower' || b.type === 'cityCenter'),
        ));
    const before = ownUnits();
    if (!commit({ type: 'setGroupOrder', unitIds, to: hex }, unitIds)) return;
    const group = lastGroupOutcome!;
    // The longest way any unit still has to go.
    let turns = 0;
    let guess = false;
    let inPosition = 0;
    for (const u of ownUnits()) {
      if (!group.ordered.includes(u.id)) continue;
      if (!u.order) {
        const inRange = distance(u.hex, hex) <= UNITS[u.type].range;
        if (!group.blocked.includes(u.id) && inRange) inPosition++;
        continue;
      }
      const planned = planMoveOrder(state, u.id, u.order.to);
      if (!planned.ok) continue;
      // A unit that still has an order needs at least one more turn.
      turns = Math.max(turns, planned.plan.turns, 1);
      guess ||= planned.plan.guess;
    }
    const message = groupOrderMessage(group, { turns, guess, attackTarget, inPosition });
    const capture = before.map(captureStarted).find((text) => text !== undefined);
    resetToIdle();
    const lines = [message?.text, capture].filter((text) => text !== undefined);
    if (lines.length > 0) {
      toast.show(lines.join('\n'), message?.kind, capture ? CAPTURE_TOAST_MS : undefined);
    }
  }

  /** Name of the city a unit is capturing, as far as the viewer is concerned (own unit or city). */
  function capturedCityName(unit: Unit): string | undefined {
    if (unit.owner === viewer) {
      return unit.capturing === null ? undefined : cityLabel(unit.capturing);
    }
    const threat = captureThreats(state, viewer).find((t) => t.unit.id === unit.id);
    return threat ? cityName(threat.city.nameIndex) : undefined;
  }

  /** Number of free shore tiles a passenger could land on (0 for units that are not aboard). */
  function landingTiles(unit: Unit): number {
    if (unit.aboard === null) return 0;
    return reachableTiles(state, unit.id, { ignoreHiddenUnits: true }).filter(
      (r) => r.kind === 'land',
    ).length;
  }

  /** Tap on a passenger in its ship's panel: select it, its landing tiles light up. */
  function selectPassenger(id: number): void {
    const p = state.units.find((u) => u.id === id);
    if (!p) return;
    const aboard = aboardState(p, landingTiles(p));
    if (aboard !== 'land') {
      toast.show(aboardText(aboard), 'error');
      return;
    }
    enterUnitMode(p, false);
  }

  /** Panel data of a unit on a move order: turns until arrival and the stop action. */
  function orderInfo(unit: Unit): {
    turns: number | null;
    guess: boolean;
    army: boolean;
    onStop(): void;
  } {
    const planned = unit.order ? planMoveOrder(state, unit.id, unit.order.to) : null;
    const group = unit.order?.group;
    return {
      turns: planned?.ok ? planned.plan.turns : null,
      guess: planned?.ok ? planned.plan.guess : false,
      army: group !== undefined,
      onStop: () => {
        const action: Action =
          group === undefined
            ? { type: 'cancelOrder', unitId: unit.id }
            : { type: 'cancelGroupOrder', group };
        if (commit(action)) {
          toast.show(group === undefined ? en.orders.stopped : en.army.stopped);
          refreshUnitMode();
        }
      },
    };
  }

  function clearDragPreview(): void {
    dragHoverHex = null;
    dragPreview = null;
  }

  /**
   * Draws the move-order paths: faint for every own unit on its way, active for the selected one
   * (unit mode). A preview replaces the entry of its unit. Called whenever state or mode change.
   */
  function showOrderPaths(preview: { unitId: number; plan: OrderPlan } | null = dragPreview): void {
    const selectedId = mode.kind === 'unit' ? mode.unitId : null;
    const paths: OrderPath[] = [];
    const units = ownUnits().filter((u) => u.id !== preview?.unitId);
    const army = mode.kind === 'army' ? mode.unitIds : null;
    for (const line of orderLineChoices(units, selectedId, army)) {
      // The first unit of the line that still has a route draws it.
      for (const id of line.unitIds) {
        const u = units.find((x) => x.id === id)!;
        const planned = planMoveOrder(state, u.id, u.order!.to);
        if (!planned.ok) continue;
        paths.push({
          path: planned.plan.path,
          stops: planned.plan.stops,
          style: line.active ? 'active' : 'faint',
          guess: planned.plan.guess,
        });
        break;
      }
    }
    if (preview) {
      paths.push({
        path: preview.plan.path,
        stops: preview.plan.stops,
        style: 'active',
        guess: preview.plan.guess,
      });
    }
    renderer.setOrderPaths(paths);
  }

  /** Plan for a far tile if it is worth an order (at least one more turn), else null. */
  function farPlan(unit: Unit, hex: Hex): OrderPlan | null {
    const planned = planMoveOrder(state, unit.id, hex);
    // A route into the fog is always worth an order (its turn count is only a guess).
    return planned.ok && (planned.plan.turns >= 1 || planned.plan.guess) ? planned.plan : null;
  }

  /** A settler sent on a far order to a known tile where no city can be founded: ask first. */
  function settlerNeedsWarning(unit: Unit, hex: Hex): boolean {
    return unit.type === 'settler' && foundSpotVerdict(state, viewer, unit.id, hex) === 'no';
  }

  function askSettlerGo(go: () => void): void {
    panel.hide();
    confirm.show({
      title: en.unitText.settlerNoSpotTitle,
      lines: [],
      confirmLabel: en.unitText.settlerGo,
      onConfirm: go,
      onCancel: () => refreshUnitMode(),
    });
  }

  /** Sets the move order at once (no confirmation); reports it if the walk of this turn stopped. */
  function commitOrder(unit: Unit, hex: Hex): void {
    if (settlerNeedsWarning(unit, hex)) {
      askSettlerGo(() => doCommitOrder(unit, hex));
      return;
    }
    doCommitOrder(unit, hex);
  }

  /** Did this unit start capturing with the last action? Then the toast text, else undefined. */
  function captureStarted(before: Unit): string | undefined {
    const after = state.units.find((u) => u.id === before.id);
    if (before.capturing !== null || !after || after.capturing === null) return undefined;
    return captureStartText(cityLabel(after.capturing), after.type);
  }

  function doCommitOrder(unit: Unit, hex: Hex): void {
    const before = state.units.find((u) => u.id === unit.id) ?? unit;
    if (!commit({ type: 'setOrder', unitId: unit.id, to: hex }, unit.id)) {
      refreshUnitMode();
      return;
    }
    // The reason the first walk stopped (enemy in sight, blocked, enemy fire ahead), if it did.
    const outcome = lastOrderOutcome;
    let stopped: string | undefined;
    if (outcome && outcome !== 'underway' && outcome !== 'arrived') {
      stopped = orderOutcomeText(outcome, unit.type).text;
    }
    const capture = captureStarted(before);
    if (capture) {
      const message = stopped ? `${stopped}\n${capture}` : capture;
      afterUnitAction(unit.id, message, 'info', CAPTURE_TOAST_MS);
    } else {
      afterUnitAction(unit.id, stopped, stopped ? 'error' : 'info');
    }
  }

  /** Moves the unit to a reachable tile; the move can be undone unless it boards or lands. */
  function moveUnit(unit: Unit, hex: Hex): void {
    const step = reachableTiles(state, unit.id, { ignoreHiddenUnits: true }).find((r) =>
      hexEquals(r.hex, hex),
    );
    const undoable = step !== undefined && step.kind === undefined && unit.aboard === null;
    const before = state.units.find((u) => u.id === unit.id) ?? unit;
    if (commit({ type: 'move', unitId: unit.id, to: hex }, undoable ? unit.id : undefined)) {
      const capture = captureStarted(before);
      if (capture) afterUnitAction(unit.id, capture, 'info', CAPTURE_TOAST_MS);
      else afterUnitAction(unit.id);
    }
  }

  /** Attacks at once (no confirmation); the expected result was shown on the target. */
  function attackUnit(attacker: Unit, defender: Unit): void {
    const preview = combatPreview(state, attacker.id, defender.id);
    // Was the target capturing one of the viewer's cities?
    const threat = captureThreats(state, viewer).find((t) => t.unit.id === defender.id);
    if (commit({ type: 'attack', unitId: attacker.id, targetId: defender.id })) {
      let message = formatAttacked(en.units[attacker.type], preview);
      if (threat) {
        const stopped = !state.units.some((u) => u.id === defender.id);
        message += `\n${captureAttackText(cityName(threat.city.nameIndex), defender.type, stopped)}`;
      }
      afterUnitAction(attacker.id, message);
    } else {
      refreshUnitMode();
    }
  }

  /** Is this unit still to be handled this turn (no order, can still act)? */
  function isWaiting(u: Unit): boolean {
    if (u.order || u.guard) return false;
    // A capturing unit must stay put: it only waits if it can attack from where it stands.
    if (u.capturing !== null) return canAttackFromHere(u);
    // A settler on a city spot waits for "Found city" even when its moves are used up.
    if (isSettlerOnSpot(u)) return true;
    return inUnitCycle(u, canAct(u), landingTiles(u));
  }

  function isSettlerOnSpot(u: Unit): boolean {
    return u.type === 'settler' && checkFoundCity(state, viewer, u.id) === null;
  }

  /** Is there a visible enemy unit or watchtower in reach without moving? */
  function canAttackFromHere(unit: Unit): boolean {
    return visibleTargets(unit).length > 0 || visibleTowerTargets(unit).length > 0;
  }

  /** The units that wait for an order, with what the ordering needs to know. */
  function waitingCandidates(): CycleCandidate[] {
    const threats = captureThreats(state, viewer);
    return ownUnits()
      .filter(isWaiting)
      .map((u) => ({
        id: u.id,
        onCitySpot: isSettlerOnSpot(u),
        canSaveCity: threats.some((t) => canStrike(state, u.id, t.unit.id)),
      }));
  }

  /**
   * After a move, order or attack: a unit that can still do something this turn stays selected.
   * Otherwise it is deselected and the panel closes. The camera never moves and no other unit is
   * selected (only the "Units" button does that). `message` (e.g. the attack result) is shown.
   */
  function afterUnitAction(
    unitId: number,
    message?: string,
    kind: 'info' | 'error' = 'info',
    durationMs?: number,
  ): void {
    const unit = state.units.find((u) => u.id === unitId && u.owner === viewer);
    const stays =
      unit !== undefined &&
      !unit.order &&
      // A settler on a city spot can still found a city, even without moves left.
      (unit.capturing === null ? canAct(unit) || isSettlerOnSpot(unit) : canAttackFromHere(unit));
    if (!stays) resetToIdle();
    if (message) toast.show(message, kind, durationMs);
  }

  function foundHere(unit: Unit): void {
    const hex = unit.hex;
    leaveUnitMode();
    selected = hex;
    preferBuilding = false;
    renderer.selectTile(hex);
    if (commit({ type: 'foundCity', unitId: unit.id })) {
      const founded = state.cities[state.cities.length - 1];
      toast.show(fill(en.flow.cityFounded, { city: founded ? cityName(founded.nameIndex) : '' }));
    }
  }

  /** Can the unit still do something this turn (a reachable tile or an attack target)? */
  function canAct(unit: Unit): boolean {
    // A passenger can only land: a move left and a free shore tile
    if (unit.aboard !== null) return !unit.attacked && unit.movesLeft > 0 && landingTiles(unit) > 0;
    if (
      !unit.attacked &&
      unit.movesLeft > 0 &&
      reachableTiles(state, unit.id, { ignoreHiddenUnits: true }).length > 0
    ) {
      return true;
    }
    return (
      attackTargets(state, unit.id).some((t) => isVisible(state, viewer, t.hex)) ||
      visibleTowerTargets(unit).length > 0
    );
  }

  /**
   * Units button: the next waiting unit (can act, no order). Units that can save a city first,
   * then settlers on a city spot, then by id. The selected unit comes last (it is kept only if it
   * is alone).
   */
  function selectNextUnit(): void {
    if (state.result) return;
    if (mode.kind === 'army') resetToIdle();
    const current = selected ? unitAt(state, selected) : undefined;
    const currentId =
      mode.kind === 'unit' ? mode.unitId : current?.owner === viewer ? current.id : undefined;
    const ids = orderWaitingUnits(waitingCandidates(), currentId);
    const next = state.units.find((u) => u.id === ids[0] && u.owner === viewer);
    if (!next) {
      toast.show(en.unitText.allDone);
      return;
    }
    enterUnitMode(next);
  }

  /** A press on an own unit that can still act turns into a drag instead of a map pan. */
  function startUnitDrag(hex: Hex | null, sx: number, sy: number): boolean {
    if (state.result || !hex || (mode.kind !== 'idle' && mode.kind !== 'unit')) return false;
    const unit = unitAt(state, hex);
    if (!unit || unit.owner !== viewer || !(canAct(unit) || unit.order)) return false;
    if (!closeNotice()) return false;
    // No re-centering: the map must stay under the finger.
    enterUnitMode(unit, false);
    if (mode.kind !== 'unit') return false;
    dragUnitId = unit.id;
    renderer.setDragGhost(unit.id, sx, sy);
    return true;
  }

  function moveUnitDrag(hex: Hex | null, sx: number, sy: number): void {
    if (dragUnitId === null) return;
    renderer.setDragGhost(dragUnitId, sx, sy);
    const unit = state.units.find((u) => u.id === dragUnitId);
    renderer.selectTile(hex ?? unit?.hex ?? null);
    if (!unit) return;
    const same = hex === dragHoverHex || (hex && dragHoverHex && hexEquals(hex, dragHoverHex));
    if (same) return;
    dragHoverHex = hex;
    dragPreview = null;
    if (
      hex &&
      !hexEquals(hex, unit.hex) &&
      !visibleTargets(unit).some((t) => hexEquals(t.hex, hex)) &&
      !towerTargetAt(unit, hex) &&
      !reachableTiles(state, unit.id, { ignoreHiddenUnits: true }).some((r) =>
        hexEquals(r.hex, hex),
      )
    ) {
      const plan = farPlan(unit, hex);
      if (plan) dragPreview = { unitId: unit.id, plan };
    }
    showOrderPaths();
  }

  function endUnitDrag(hex: Hex | null): void {
    const id = dragUnitId;
    if (id === null) return;
    dragUnitId = null;
    renderer.setDragGhost(null);
    clearDragPreview();
    showOrderPaths();
    const unit = state.units.find((u) => u.id === id);
    if (mode.kind !== 'unit' || mode.unitId !== id || !unit) {
      renderer.selectTile(selected);
      return;
    }
    if (hex && !hexEquals(hex, unit.hex)) {
      const target = visibleTargets(unit).find((t) => hexEquals(t.hex, hex));
      if (target) {
        attackUnit(unit, target);
        return;
      }
      const tower = towerTargetAt(unit, hex);
      if (tower) {
        attackTower(unit, tower);
        return;
      }
      if (
        reachableTiles(state, unit.id, { ignoreHiddenUnits: true }).some((r) =>
          hexEquals(r.hex, hex),
        )
      ) {
        moveUnit(unit, hex);
        return;
      }
      if (farPlan(unit, hex)) {
        commitOrder(unit, hex);
        return;
      }
    }
    // Dropped elsewhere: nothing happens, the unit stays selected.
    refreshUnitMode();
  }

  function cancelUnitDrag(): void {
    if (dragUnitId === null) return;
    dragUnitId = null;
    renderer.setDragGhost(null);
    clearDragPreview();
    refreshUnitMode();
    showOrderPaths();
  }

  function enterUnitMode(unit: Unit, center = true): void {
    resetToIdle();
    mode = { kind: 'unit', unitId: unit.id };
    selected = unit.hex;
    preferBuilding = false;
    renderer.selectTile(unit.hex);
    bottomBar.setMode('units');
    refreshUnitMode();
    if (center) centerAbovePanel(unit.hex);
  }

  /**
   * Moves the camera only when needed: the hex is outside the free map area (between the top and
   * bottom bar) or hidden under / right next to an open panel. Otherwise the map stays still.
   * If it has to move, the hex goes to the free area above (or, on wide screens, beside) the panel.
   * On short landscape screens the panel is a full-height strip on the right: the hex goes to the
   * free area to its left. `always` moves the camera also when the hex is visible already.
   */
  function centerAbovePanel(hex: Hex, always = false): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const rectOf = (e: Element | null): Rect | null => {
      const r = e?.getBoundingClientRect();
      return r && r.width > 0 && r.height > 0
        ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
        : null;
    };
    const topBar = rectOf(document.querySelector('.resource-bar'));
    const bottomBar = rectOf(document.querySelector('.bottom-bar'));
    const free: Rect = { left: 0, top: topBar?.bottom ?? 0, right: w, bottom: bottomBar?.top ?? h };
    const sheets = Array.from(document.querySelectorAll<HTMLElement>('.sheet'))
      .filter((e) => !e.hidden)
      .map(rectOf)
      .filter((r): r is Rect => r !== null);
    if (
      !always &&
      !needsCentering(renderer.hexToScreen(hex), free, sheets, cameraConfig.keepVisibleMarginPx)
    ) {
      return;
    }
    if (window.matchMedia(SIDE_PANEL_QUERY).matches && sheets.length > 0) {
      const side = sheets.reduce((a, b) => (b.left < a.left ? b : a));
      const target = sidePanelFreeCenter(free, side);
      renderer.centerOnScreenPoint(hex, target.x, target.y);
      return;
    }
    const rect = document.querySelector<HTMLElement>('.tile-info');
    const panelRect = rect && !rect.hidden ? rect.getBoundingClientRect() : null;
    if (!panelRect) {
      renderer.centerOn(hex);
    } else if (w >= WIDE_SCREEN_MIN_WIDTH_PX) {
      // Card at the bottom left: use the area to its right.
      renderer.centerOnScreenPoint(hex, (panelRect.right + w) / 2, h / 2);
    } else {
      // Bottom sheet: use the area between the top bar and the sheet.
      const top = free.top;
      renderer.centerOnScreenPoint(hex, w / 2, (top + panelRect.top) / 2);
    }
  }

  /** Leaves unit mode but keeps the selection (highlights and targets are cleared). */
  function leaveUnitMode(): void {
    mode = { kind: 'idle' };
    renderer.setHighlights([]);
    showFireZone(null);
    renderer.setAttackTargets([]);
    bottomBar.setMode('idle');
    showOrderPaths();
  }

  /** Signature of the fire zone currently drawn (the layer is repainted only when it changes). */
  let fireZoneKey = '';

  /** Tints the fire zone of known enemy cities and watchtowers while an own unit is selected. */
  function showFireZone(unit: Unit | null): void {
    const hexes: Hex[] = [];
    if (unit) {
      const zone = fireZone(state, viewer);
      for (let i = 0; i < zone.length; i++) if (zone[i]) hexes.push(hexAtIndex(state.map, i));
    }
    const key = hexes.map((h) => `${h.q},${h.r}`).join(';');
    if (key === fireZoneKey) return;
    fireZoneKey = key;
    renderer.setFireZone(hexes);
  }

  /** Redraws panel, highlights and red targets of the selected unit after any change. */
  function refreshUnitMode(): void {
    if (mode.kind !== 'unit') return;
    const unitId = mode.unitId;
    const unit = state.units.find((u) => u.id === unitId && u.owner === viewer);
    if (!unit) {
      resetToIdle();
      return;
    }
    selected = unit.hex;
    renderer.selectTile(unit.hex);
    // A settler on a city spot stays selected: it can still found its city.
    if (!canAct(unit) && !unit.order && !isSettlerOnSpot(unit)) {
      // Nothing left to do: back to idle, the unit stays selected ("Done for this turn").
      leaveUnitMode();
      showPanel();
      return;
    }
    const reach = reachableTiles(state, unit.id, { ignoreHiddenUnits: true });
    showFireZone(unit);
    renderer.setHighlights(
      reach.map((r) => r.hex),
      reach.filter((r) => r.kind === 'board').map((r) => r.hex),
    );
    renderer.setAttackTargets(
      attackPreviews(unit).map((t) => ({ hex: t.hex, label: attackLabel(t.preview) })),
    );
    showUnitPanel(unit);
    showOrderPaths();
  }

  /** The attack targets that carry a label (units and towers in reach) with their predictions. */
  function attackPreviews(unit: Unit): { hex: Hex; preview: CombatPreview }[] {
    return visibleTargets(unit)
      .map((t) => ({ hex: t.hex, preview: combatPreview(state, unit.id, t.id) }))
      .concat(
        visibleTowerTargets(unit)
          .filter((b) => towerTargetAt(unit, b.hex))
          .map((b) => ({ hex: b.hex, preview: towerCombatPreview(state, unit.id, b.id) })),
      );
  }

  /** Enemy watchtowers in reach on tiles the player currently sees. */
  function visibleTowerTargets(unit: Unit): Building[] {
    return towerTargets(state, unit.id).filter((b) => isVisible(state, viewer, b.hex));
  }

  /** The tower to attack on this hex (only if no attackable enemy unit stands there: unit first). */
  function towerTargetAt(unit: Unit, hex: Hex): Building | undefined {
    if (visibleTargets(unit).some((t) => hexEquals(t.hex, hex))) return undefined;
    // A tap on an own unit standing on an enemy tower selects that unit, it never attacks.
    if (state.units.some((u) => u.owner === viewer && hexEquals(u.hex, hex))) return undefined;
    return visibleTowerTargets(unit).find((b) => hexEquals(b.hex, hex));
  }

  /** Attacks a watchtower at once (no confirmation, not undoable). */
  function attackTower(attacker: Unit, tower: Building): void {
    const preview = towerCombatPreview(state, attacker.id, tower.id);
    const max = militaryConfig.defense.towerHp;
    if (commit({ type: 'attackTower', unitId: attacker.id, buildingId: tower.id })) {
      const message = preview.defenderDies
        ? en.attack.towerDestroyed
        : fill(en.attack.towerDamaged, {
            n: preview.damage,
            hp: Math.max(0, towerHp(tower) - preview.damage),
            max,
          });
      afterUnitAction(attacker.id, message);
    } else {
      refreshUnitMode();
    }
  }

  function visibleTargets(unit: Unit): Unit[] {
    return attackTargets(state, unit.id).filter((t) => isVisible(state, viewer, t.hex));
  }

  /** A tap while a unit is selected: move, order or attack at once, switch unit or fall back to the idle tap. */
  function tapUnitMode(unitId: number, hex: Hex | null): void {
    const unit = state.units.find((u) => u.id === unitId);
    if (!unit || !hex) {
      leaveUnitMode();
      tapIdle(hex);
      return;
    }
    const target = visibleTargets(unit).find((t) => hexEquals(t.hex, hex));
    if (target) {
      attackUnit(unit, target);
      return;
    }
    const tower = towerTargetAt(unit, hex);
    if (tower) {
      attackTower(unit, tower);
      return;
    }
    if (
      reachableTiles(state, unit.id, { ignoreHiddenUnits: true }).some((r) => hexEquals(r.hex, hex))
    ) {
      moveUnit(unit, hex);
      return;
    }
    const other = unitAt(state, hex);
    if (other && other.owner === viewer) {
      if (other.id !== unit.id) {
        enterUnitMode(other);
      } else if (buildingAt(hex)) {
        leaveUnitMode();
        preferBuilding = true;
        showPanel();
        centerAbovePanel(hex);
      }
      return;
    }
    if (farPlan(unit, hex)) {
      commitOrder(unit, hex);
      return;
    }
    leaveUnitMode();
    tapIdle(hex);
  }

  /** Panel for a tile without building and road: build list in own territory, else a hint. */
  function showEmptyTile(hex: Hex, terrain: TerrainId): void {
    if (ownerAt(state, hex) !== viewer) {
      // Any enemy building on an explored tile (the tile is explored, or it could not be tapped).
      const enemy = state.buildings.find((b) => b.owner !== viewer && hexEquals(b.hex, hex));
      // The current health of an enemy tower is only known while the tile is in sight
      const health =
        enemy?.type === 'borderTower' && isVisible(state, viewer, hex)
          ? healthText(towerHp(enemy), militaryConfig.defense.towerHp)
          : undefined;
      panel.showTerrain(hex, terrain, {
        enemyBuilding: enemy
          ? { type: enemy.type, owner: civName(state, enemy.owner), health }
          : undefined,
        note: enemy || TERRAIN[terrain].isWater ? undefined : en.tileInfo.outsideNote,
      });
      return;
    }
    const options = buildOptionsFor(state, viewer, hex);
    const roadOk = planRoad(state, viewer, hex, hex).ok;
    panel.showTerrain(hex, terrain, {
      build: {
        options,
        stock: stockOf(state),
        onBuild: (id, withRoad) => {
          if (withRoad) {
            buildWithRoad(id, hex);
          } else if (commit({ type: 'build', building: id, hex })) {
            toast.show(fill(en.flow.built, { building: en.buildings[id] }));
          }
        },
      },
      onRoadFrom: roadOk ? () => startRoadFrom(hex) : undefined,
      note: options.length === 0 && !roadOk ? en.tileInfo.nothingToBuild : undefined,
    });
  }

  /** "Road from here": skips the start tap and waits for the road's end tile. */
  function startRoadFrom(hex: Hex): void {
    resetToIdle();
    mode = { kind: 'roadEnd', from: hex };
    bottomBar.setMode('build');
    renderer.setHighlights([hex]);
    banner.show(en.flow.roadEndPrompt);
  }

  /** Build menu → Road: waits for the road's start tile. */
  function startRoadFlow(): void {
    menuOpen = false;
    menu.close();
    mode = { kind: 'roadStart' };
    bottomBar.setMode('build');
    banner.show(en.flow.roadStartPrompt);
  }

  function askDemolish(title: string, doneText: string, hex: Hex): void {
    panel.hide();
    confirm.show({
      title,
      lines: [en.flow.demolishNoRefund],
      confirmLabel: en.ui.demolish,
      danger: true,
      onConfirm: () => {
        if (commit({ type: 'demolish', hex })) {
          toast.show(doneText);
          selected = null;
          renderer.selectTile(null);
          panel.hide();
        } else {
          showPanel();
        }
      },
      onCancel: () => showPanel(),
    });
  }

  function cityLabel(cityId: number): string {
    const city = state.cities.find((c) => c.id === cityId);
    return city ? cityName(city.nameIndex) : en.cityPanel.fallbackName;
  }

  function askAdvance(cityId: number): void {
    const check = advanceCheck(state, cityId);
    if (!check?.to) return;
    const target = check.to;
    const names = BUILDING_IDS.filter((id) => BUILDINGS[id].minLevel === target).map((id) =>
      en.buildings[id].toLowerCase(),
    );
    const list =
      names.length > 1
        ? `${names.slice(0, -1).join(', ')} ${en.cityPanel.listAnd} ${names[names.length - 1]}`
        : names.join('');
    const lines = [`${en.ui.cost}: ${formatGoods(check.cost.cost) || '–'}`];
    if (names.length > 0) lines.push(fill(en.cityPanel.advanceUnlocks, { list }));
    panel.hide();
    confirm.show({
      title: `${formatAdvanceTo(target)}?`,
      lines,
      confirmLabel: en.cityPanel.advanceConfirm,
      onConfirm: () => {
        if (commit({ type: 'advanceCity', cityId }))
          toast.show(formatAdvanced(cityLabel(cityId), target));
        else showPanel();
      },
      onCancel: () => showPanel(),
    });
  }

  function startPlacing(id: BuildingId, only?: Hex[]): void {
    menuOpen = false;
    menu.close();
    mode = { kind: 'placing', building: id };
    const spots = only ?? validPlacements(state, viewer, id);
    renderer.setHighlights(spots);
    banner.show(fill(en.flow.placePrompt, { building: en.buildings[id] }));
    bottomBar.setMode('build');
    showAllSpots(spots);
  }

  /**
   * Moves the camera (zooming out if needed) so that all placement spots are in the free part of
   * the screen: below the top bar and the mode banner, above the bottom bar and any open panel,
   * beside a side panel. Nothing moves if they are all in view already.
   */
  function showAllSpots(spots: readonly Hex[]): void {
    if (spots.length === 0) return;
    const rectOf = (e: Element | null): Rect | null => {
      const r = e?.getBoundingClientRect();
      return r && r.width > 0 && r.height > 0
        ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
        : null;
    };
    const w = window.innerWidth;
    const h = window.innerHeight;
    const top = Math.max(
      rectOf(document.querySelector('.resource-bar'))?.bottom ?? 0,
      rectOf(document.querySelector('.mode-banner'))?.bottom ?? 0,
    );
    const sheets = Array.from(document.querySelectorAll<HTMLElement>('.sheet'))
      .filter((e) => !e.hidden)
      .map(rectOf)
      .filter((r): r is Rect => r !== null);
    const short = window.matchMedia(SIDE_PANEL_QUERY).matches;
    const layout = short ? 'side' : w >= WIDE_SCREEN_MIN_WIDTH_PX ? 'card' : 'bottom';
    let area: Rect;
    if (short) {
      // Short landscape: the bottom bar is only a button group in each corner, the middle of the
      // screen below the banner is free map.
      const actions = rectOf(document.querySelector('.bottom-bar__actions'));
      const endTurn = rectOf(document.querySelector('.end-turn-wrap'));
      area = { left: actions?.right ?? 0, top, right: endTurn?.left ?? w, bottom: h };
    } else {
      area = {
        left: 0,
        top,
        right: w,
        bottom: rectOf(document.querySelector('.bottom-bar'))?.top ?? h,
      };
    }
    const free = freeAreaBesidePanels(area, sheets, layout);
    const cities = state.buildings
      .filter((b) => b.type === 'cityCenter' && b.owner === viewer)
      .map((b) => b.hex);
    renderer.fitHexes(spots, free, cities);
  }

  function onTileTap(hex: Hex | null): void {
    // A tap on the map closes any open sheet or menu and counts as a fresh tap.
    // Cancel path: a build confirm sheet clears the selection marker on cancel.
    confirm.cancel();
    // Closing one notice may have opened the next one: the tap ends here.
    if (confirm.isStickyOpen()) return;
    closeSheets();
    renderer.setPathPreview(null);
    if (menuOpen) {
      menuOpen = false;
      menu.close();
      bottomBar.setMode('idle');
    }
    switch (mode.kind) {
      case 'idle':
        tapIdle(hex);
        break;
      case 'placing':
        if (hex) tapPlacing(mode.building, hex);
        break;
      case 'roadStart':
        if (hex) tapRoadStart(hex);
        break;
      case 'roadEnd':
        if (hex) tapRoadEnd(mode.from, hex);
        break;
      case 'unit':
        tapUnitMode(mode.unitId, hex);
        break;
      case 'army':
        tapArmyMode(mode.unitIds, hex);
        break;
    }
  }

  function tapIdle(hex: Hex | null): void {
    const same = hex !== null && selected !== null && hexEquals(selected, hex);
    if (hex && !same && !isExplored(hex)) {
      // Fog: nothing is revealed about an unexplored tile.
      selected = null;
      preferBuilding = false;
      renderer.selectTile(null);
      panel.hide();
      toast.show(en.unitText.unexplored);
      return;
    }
    const unit = hex ? unitAt(state, hex) : undefined;
    if (hex && same && unit?.owner === viewer && buildingAt(hex) && !preferBuilding) {
      // Second tap on a unit standing on a building: show the building instead.
      preferBuilding = true;
      showPanel();
      centerAbovePanel(hex);
      return;
    }
    selected = hex && !same ? hex : null;
    preferBuilding = false;
    renderer.selectTile(selected);
    if (selected && unit && unit.owner === viewer) {
      enterUnitMode(unit);
      return;
    }
    showPanel();
    // Only moves the camera if the tile is hidden under its own panel.
    if (selected) centerAbovePanel(selected);
  }

  function tapPlacing(id: BuildingId, hex: Hex): void {
    const error = checkPlacement(state, viewer, id, hex);
    if (error) {
      selected = null;
      renderer.selectTile(null);
      toast.show(formatError(error), 'error');
      return;
    }
    const def = BUILDINGS[id];
    selected = hex;
    renderer.selectTile(hex);
    const cost = buildingCost(state, viewer, id);
    const lines = [`${en.ui.cost}: ${formatGoods(cost) || '–'}`];
    const perTurn = perTurnText(id);
    if (perTurn) lines.push(perTurn);
    // Border tower and co.: show the land that would be claimed.
    const restoreHighlights = (): void =>
      renderer.setHighlights(validPlacements(state, viewer, id));
    if (def.territoryRadius > 0) {
      const gain = territoryGain(state, hex, def.territoryRadius);
      renderer.setHighlights(gain);
      lines.push(formatTerritoryGain(gain.length));
    }
    // Connection: a building that works only with a road link may need new road tiles.
    const info = needsConnection(id)
      ? roadConnection(state, roadField(state, viewer), hex)
      : { cost: 0, target: null };
    let alt: ConfirmOptions['alt'];
    if (info === null) {
      lines.push(en.flow.noRoadReach);
    } else if (info.cost > 0) {
      lines.push(formatNotConnected(info.cost));
      const total = costWithRoad(cost, info.cost);
      const stock = stockOf(state);
      alt = {
        label: fill(en.flow.buildWithRoad, { cost: formatGoods(costWithRoad({}, info.cost)) }),
        disabledReason: canAfford(stock, total)
          ? undefined
          : formatMissing(missingGoods(stock, total)),
        onConfirm: () => {
          if (buildWithRoad(id, hex)) resetToIdle();
          else {
            selected = null;
            renderer.selectTile(null);
            restoreHighlights();
          }
        },
      };
    }
    confirm.show({
      title: fill(en.flow.buildConfirmTitle, { building: en.buildings[id] }),
      lines,
      confirmLabel: en.ui.build,
      alt,
      onConfirm: () => {
        if (commit({ type: 'build', building: id, hex })) {
          toast.show(fill(en.flow.built, { building: en.buildings[id] }));
          resetToIdle();
        } else {
          selected = null;
          renderer.selectTile(null);
          restoreHighlights();
        }
      },
      onCancel: () => {
        selected = null;
        renderer.selectTile(null);
        restoreHighlights();
      },
    });
    // The confirm sheet may cover the tapped spot (side panel): move the camera only if it does.
    centerAbovePanel(hex);
  }

  function tapRoadStart(hex: Hex): void {
    const result = planRoad(state, viewer, hex, hex);
    if (!result.ok) {
      toast.show(formatError(result.error), 'error');
      return;
    }
    mode = { kind: 'roadEnd', from: hex };
    renderer.setHighlights([hex]);
    banner.show(en.flow.roadEndPrompt);
  }

  function tapRoadEnd(from: Hex, to: Hex): void {
    const result = planRoad(state, viewer, from, to);
    if (!result.ok) {
      toast.show(formatError(result.error), 'error');
      return;
    }
    const { plan } = result;
    renderer.setPathPreview(plan.path, plan.newTiles);
    const stock = stockOf(state);
    let disabledReason: string | undefined;
    if (plan.newTiles.length === 0) disabledReason = en.flow.roadNothingNew;
    else if (!canAfford(stock, plan.cost)) {
      disabledReason = formatMissing(missingGoods(stock, plan.cost));
    }
    confirm.show({
      title: en.flow.roadConfirmTitle,
      lines: [
        formatRoadTiles(plan.newTiles.length),
        `${en.ui.cost}: ${formatGoods(plan.cost) || '–'}`,
      ],
      confirmLabel: en.ui.build,
      disabledReason,
      onConfirm: () => {
        if (commit({ type: 'buildRoad', from, to })) {
          toast.show(en.flow.roadBuilt);
          resetToIdle();
        } else {
          renderer.setPathPreview(null);
        }
      },
      onCancel: () => renderer.setPathPreview(null),
    });
    // The confirm sheet may cover the road's end tile: move the camera only if it does.
    centerAbovePanel(to);
  }

  refresh();
  // Several humans: the cover is up before the first human sees their map.
  if (!watch && !state.result && state.players.filter((p) => p.isHuman).length > 1) {
    restoreCamera();
    handover.show(state, viewer);
  } else {
    // A continued game may have been saved while a city was being captured.
    showCaptureThreats();
  }
  if (watch) startWatch();
  // A new or loaded game is saved right away, so Continue always has something to continue.
  autosave();
}
