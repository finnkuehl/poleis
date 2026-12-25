// The heart of the director mode (pure): one `advance()` = one frame. The regie clock
// (frameCount / fps) is the only clock; nothing here looks at real time.
import { hexToPixel, offsetToAxial } from '../core/hex';
import type { GameState } from '../core/state';
import { hexSize } from '../render/config';
import { cameraAt, resolveKeyframes, type PathCamera, type ResolvedKeyframe } from './cameraPath';
import { BATTLE_MAX_ROUNDS, buildEventLog, type RegieEvent } from './events';
import { regieMessages } from './messages';
import { buildBeats, frameAt, traceRounds, turnRawEvents, type StageFrame } from './moment';
import { turnTarget } from './schedule';
import type { Scenario } from './scenario';
import { advanceTo, createRegieState, stateHash, type RawEvent } from './simulation';
import { buildStatus, type RegieStatus } from './status';

export interface Director {
  readonly totalFrames: number;
  readonly frameCount: number;
  readonly done: boolean;
  /** Current game state. */
  readonly state: GameState;
  /** Regie clock in seconds. */
  readonly time: number;
  /** Rounds actually shown (moment with "ereignis": resolved from the event). */
  readonly roundFrom: number;
  readonly roundTo: number;
  /**
   * Camera (scenario units) at the current position of the clip, or at `frame` if given.
   * `fillZoom`: the scenario zoom that stands for "fuellend" (depends on the image size).
   */
  camera(fillZoom?: number, frame?: number): PathCamera;
  /** Moves one frame on; returns true if the game state changed (map layers need a redraw). */
  advance(): boolean;
  hash(): string;
  /** Format "moment": the staging of the current frame; null for the other formats. */
  stage(): StageFrame | null;
  /** Event log of the scenario (computed on the first call unless it was needed earlier; may take long). */
  events(): RegieEvent[];
  status(): RegieStatus;
}

/** Rounds simulated beyond the clip, so battle ids never depend on where the scenario ends. */
const LOOKAHEAD = BATTLE_MAX_ROUNDS;

export function createDirector(scenario: Scenario): Director {
  const collected: RawEvent[] = [];
  const collect = (events: RawEvent[]): void => {
    collected.push(...events);
  };
  const isMoment = scenario.format === 'moment';
  const start = createRegieState(scenario, collect);
  const turnLimit = start.settings.turnLimit;
  const roundFrom = scenario.roundFrom;
  let roundTo = scenario.roundTo;

  // `rawState` is the end of the raw event sequence in `collected`
  let rawState = start;
  const extendRaw = (toRound: number): void => {
    rawState = advanceTo(rawState, { turn: Math.min(turnLimit, toRound) + 1, slot: 0 }, collect);
  };
  const buildLog = (): RegieEvent[] => {
    extendRaw(roundTo + LOOKAHEAD);
    return buildEventLog(collected, rawState).filter((e) => e.runde <= roundTo);
  };
  let log: RegieEvent[] | null = null;
  const eventLog = (): RegieEvent[] => {
    if (scenario.format === 'kartenflug') return [];
    log ??= buildLog();
    return log;
  };

  // Moment: resolve the event (if any) and trace the rounds
  let chosen: RegieEvent | null = null;
  let trace: ReturnType<typeof traceRounds> | null = null;
  if (isMoment) {
    if (scenario.eventId !== null) {
      extendRaw(scenario.roundTo + LOOKAHEAD);
      const found = buildEventLog(collected, rawState).find((e) => e.id === scenario.eventId);
      if (!found) throw new Error(regieMessages.unknownEvent + scenario.eventId);
      chosen = found;
      roundTo = found.rundeBis;
    }
    trace = traceRounds(start, roundTo);
    if (scenario.eventId === null) {
      // The traced rounds are the next part of the raw event sequence
      for (const turn of trace.turns) collect(turnRawEvents(turn));
      rawState = trace.end;
    }
  }

  const needsPlace = (...places: string[]): boolean =>
    scenario.camera.some((k) => k.target.kind === 'place' && places.includes(k.target.place));

  // The end state is only simulated if a keyframe needs it (costs time); `start` stays untouched
  let endState = start;
  if (trace) endState = trace.end;
  else if (needsPlace('groessteStadt', 'land') && scenario.format === 'zeitraffer') {
    extendRaw(roundTo);
    endState = rawState;
  }

  let eventPos: { x: number; y: number } | null = null;
  if (isMoment && needsPlace('ereignis')) {
    let best = chosen;
    if (best === null) {
      for (const e of eventLog()) {
        if (e.rundeBis < roundFrom || e.runde > roundTo) continue;
        if (best === null || e.gewicht > best.gewicht) best = e;
      }
    }
    if (best) eventPos = hexToPixel(offsetToAxial({ col: best.x, row: best.y }), hexSize);
  }
  const keyframes: ResolvedKeyframe[] = resolveKeyframes(
    scenario.camera,
    start,
    endState,
    eventPos,
  );

  const beats = trace ? buildBeats(trace.turns) : [];
  const total = scenario.totalFrames;
  let frameCount = 0;
  let state = start;
  let stageCache: { frame: number; stage: StageFrame } | null = null;
  const stageOf = (frame: number): StageFrame | null => {
    if (!trace) return null;
    if (stageCache?.frame !== frame) {
      stageCache = { frame, stage: frameAt(beats, trace.end, frame, total) };
    }
    return stageCache.stage;
  };
  if (isMoment) state = stageOf(0)?.state ?? start;

  return {
    totalFrames: total,
    roundFrom,
    roundTo,
    get frameCount() {
      return frameCount;
    },
    get done() {
      return frameCount >= total;
    },
    get state() {
      return state;
    },
    get time() {
      return frameCount / scenario.fps;
    },
    camera: (fillZoom = 1, frame = frameCount) => cameraAt(frame / total, keyframes, fillZoom),
    advance() {
      if (frameCount >= total) return false;
      frameCount += 1;
      if (isMoment) {
        const next = stageOf(frameCount)?.state ?? state;
        const changed = next !== state;
        state = next;
        return changed;
      }
      if (scenario.format !== 'zeitraffer') return false;
      const next = advanceTo(
        state,
        turnTarget(frameCount, total, roundFrom, roundTo, scenario.civCount),
      );
      const changed = next !== state;
      state = next;
      return changed;
    },
    hash: () => stateHash(state),
    stage: () => stageOf(frameCount),
    events: eventLog,
    status: () => buildStatus(state, stageOf(frameCount)?.scene ?? null),
  };
}
