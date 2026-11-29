// Browser part of the director mode: builds the renderer and exposes `window.__poleisRegie`,
// through which an external script advances the game frame by frame and reads the canvas.
import { createRenderer, type Renderer } from '../render/app';
import { hexSize } from '../render/config';
import { economyOverview, housing, previewProduction, type BuildingStatus } from '../core/rules';
import type { Goods, Stock } from '../data';
import type { GameState } from '../core/state';
import { createResourceBar } from '../ui/resourceBar';
import { startAuto } from './auto';
import { createBackdrop, SEA_MARGIN, unionRect, visibleWorldRect, type Backdrop } from './backdrop';
import { coverZoom, toScreenCamera } from './cameraPath';
import type { CameraState } from '../render/camera';
import { createDirector, type Director } from './director';
import type { RegieEvent } from './events';
import type { RegieStatus } from './status';
import { createOverlay, type Overlay } from './overlay';
import { regieMessages } from './messages';
import { parseScenario } from './scenario';

export interface PoleisRegie {
  version: 1;
  ready: Promise<void>;
  totalFrames: number;
  frameCount: number;
  done: boolean;
  step(): Promise<void>;
  canvas: HTMLCanvasElement;
  stateHash(): string;
  error: string | null;
  /** Names of the optional abilities of this build, so a recorder can detect older versions. */
  features: readonly string[];
  /** Round, civilizations, cities (and for "moment" the scene of the current frame); plain JSON data. */
  status(): RegieStatus | null;
  /** Events of the scenario, sorted by round; the first call may take long (it plays the game ahead). */
  events(): RegieEvent[];
}

declare global {
  interface Window {
    __poleisRegie?: PoleisRegie;
  }
}

const PLAYER = 0;

function showMessage(ui: HTMLElement, text: string): void {
  const p = document.createElement('p');
  p.textContent = text;
  p.style.cssText = 'color:#f4e9d8;font-family:Georgia,serif;padding:24px;text-align:center;';
  ui.appendChild(p);
}

export function startRegie(appContainer: HTMLElement, uiContainer: HTMLElement): void {
  const params = new URL(window.location.href).searchParams;
  const parsed = parseScenario(params.get('szenario'));

  let director: Director | null = null;
  let renderer: Renderer | null = null;
  let error: string | null = null;
  let canvas: HTMLCanvasElement = document.createElement('canvas');
  let stepping: Promise<void> = Promise.resolve();

  const fail = (e: unknown): string => {
    const text = e instanceof Error ? e.message : String(e);
    console.error(e);
    error = text;
    showMessage(uiContainer, text);
    return text;
  };

  let resolveReady!: () => void;
  let rejectReady!: (e: Error) => void;
  const ready = new Promise<void>((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  });
  ready.catch(() => undefined);

  const api: PoleisRegie = {
    version: 1,
    ready,
    get totalFrames() {
      return director?.totalFrames ?? 0;
    },
    get frameCount() {
      return director?.frameCount ?? 0;
    },
    get done() {
      return director?.done ?? error !== null;
    },
    get canvas() {
      return canvas;
    },
    get error() {
      return error;
    },
    features: ['status', 'events', 'moment'],
    status: () => (director ? structuredClone(director.status()) : null),
    events: () => (director ? structuredClone(director.events()) : []),
    stateHash: () => director?.hash() ?? '',
    step: () => {
      // Steps run one after another, even if the caller does not wait
      const run = stepping.then(async () => {
        // After an error every further step fails loudly, so a capture loop cannot spin forever
        if (error !== null) throw new Error(error);
        if (!director || director.done) return;
        await ready;
        if (!renderer) return;
        try {
          drawFrame(director, renderer, director.advance());
        } catch (e) {
          fail(e);
          throw e;
        }
      });
      stepping = run.catch(() => undefined);
      return run;
    },
  };
  window.__poleisRegie = api;

  if (!parsed.ok) {
    error = parsed.error;
    showMessage(uiContainer, parsed.error);
    rejectReady(new Error(parsed.error));
    return;
  }
  const scenario = parsed.scenario;
  let dir: Director;
  try {
    dir = createDirector(scenario);
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    console.error(e);
    error = text;
    showMessage(uiContainer, text);
    rejectReady(new Error(text));
    return;
  }
  director = dir;

  let updateBar: ((state: GameState) => void) | null = null;
  if (scenario.ui) {
    const bar = createResourceBar(uiContainer, { onOverview() {} });
    updateBar = (state) => {
      const overview = economyOverview(state, PLAYER);
      const forecast: Goods = {};
      for (const flow of overview.goods) forecast[flow.good] = flow.net;
      const player = state.players.find((p) => p.id === PLAYER);
      const stock: Stock | undefined = player?.goods;
      if (!stock) return;
      let residents = 0;
      let housingSum = 0;
      for (const c of state.cities) {
        if (c.owner !== PLAYER) continue;
        residents += c.residents;
        housingSum += housing(state, c.id);
      }
      bar.update(stock, forecast, { residents, housing: housingSum }, overview.workers);
      const limit = state.settings.victory.points ? state.settings.turnLimit : null;
      bar.setTurn(state.turn, limit);
    };
  }

  const redrawState = (r: Renderer, state: GameState): void => {
    const statuses: Record<number, BuildingStatus> = {};
    for (const report of previewProduction(state, PLAYER).buildings) {
      statuses[report.buildingId] = report.status;
    }
    r.setState(state, statuses, PLAYER);
    updateBar?.(state);
  };

  let backdrop: Backdrop | null = null;
  let overlay: Overlay | null = null;
  // Whether the previous frame had staged units / attack targets (to clear them only once)
  let hadStaging = false;
  let hadTargets = false;

  /** Screen camera of the current frame (or of `frame`); "fuellend" depends on the image size. */
  const screenCamera = (d: Director, r: Renderer, frame?: number): CameraState => {
    const fill = coverZoom(r.worldBounds, r.viewport());
    return toScreenCamera(d.camera(fill, frame), r.worldBounds, r.viewport());
  };

  function drawFrame(d: Director, r: Renderer, stateChanged: boolean): void {
    if (stateChanged) redrawState(r, d.state);
    if (overlay) {
      // After redrawState: setState redraws the units, the staging goes on top of that
      const stage = d.stage();
      const staged = stage !== null && stage.units.length > 0;
      if (staged) {
        r.setUnitStaging(
          new Map(stage.units.map((u) => [u.id, { x: u.x, y: u.y, alpha: u.alpha }])),
        );
      } else if (hadStaging) {
        r.setUnitStaging(null);
      }
      hadStaging = staged;
      const targets = stage?.targets ?? [];
      if (targets.length > 0 || hadTargets) r.setAttackTargets(targets);
      hadTargets = targets.length > 0;
      overlay.draw(stage);
    }
    const cam = screenCamera(d, r);
    r.setCamera(cam);
    backdrop?.cover(visibleWorldRect(cam, r.viewport()));
    r.app.render();
  }

  void (async () => {
    try {
      await document.fonts.ready;
      const r = await createRenderer(appContainer, dir.state, () => undefined, undefined, {
        resolution: 1,
        preserveDrawingBuffer: true,
        autoStart: false,
        // Without fog: open sea beyond the map edge (with fog the dark background stays)
        ...(!scenario.fog && { seaMargin: SEA_MARGIN }),
      });
      if (!scenario.fog) {
        // Far sea below the map view (the world container holds the map view as its only child)
        backdrop = createBackdrop(hexSize);
        r.world.addChildAt(backdrop.layer, 0);
        // Paint it once for everything the camera will see in the clip (no repaint on the way)
        let seen = visibleWorldRect(screenCamera(dir, r, 0), r.viewport());
        for (let f = 1; f <= dir.totalFrames; f++) {
          seen = unionRect(seen, visibleWorldRect(screenCamera(dir, r, f), r.viewport()));
        }
        backdrop.cover(seen);
      }
      if (scenario.format === 'moment') {
        // On top of the map view (the backdrop, if any, sits below it)
        overlay = createOverlay(hexSize);
        r.world.addChild(overlay.layer);
      }
      r.setRevealAll(!scenario.fog);
      canvas = r.app.canvas;
      redrawState(r, dir.state);
      drawFrame(dir, r, false);
      renderer = r;
      resolveReady();
    } catch (e) {
      rejectReady(new Error(regieMessages.loadFailed + fail(e)));
    }
  })();

  if (params.get('auto') === '1') {
    void ready.then(
      () =>
        startAuto(
          scenario.fps,
          () => api.step(),
          () => api.done || error !== null,
        ),
      () => undefined,
    );
  }
}
