// The heart of the director mode (pure): one `advance()` = one frame. The regie clock
// (frameCount / fps) is the only clock; nothing here looks at real time.
import type { GameState } from '../core/state';
import { cameraAt, resolveKeyframes, type PathCamera, type ResolvedKeyframe } from './cameraPath';
import { turnTarget } from './schedule';
import type { Scenario } from './scenario';
import { advanceTo, createRegieState, stateHash } from './simulation';

export interface Director {
  readonly totalFrames: number;
  readonly frameCount: number;
  readonly done: boolean;
  /** Current game state. */
  readonly state: GameState;
  /** Regie clock in seconds. */
  readonly time: number;
  /**
   * Camera (scenario units) at the current position of the clip, or at `frame` if given.
   * `fillZoom`: the scenario zoom that stands for "fuellend" (depends on the image size).
   */
  camera(fillZoom?: number, frame?: number): PathCamera;
  /** Moves one frame on; returns true if the game state changed (map layers need a redraw). */
  advance(): boolean;
  hash(): string;
}

export function createDirector(scenario: Scenario): Director {
  let state = createRegieState(scenario);
  // The end state is only simulated if a keyframe needs it (costs time); `state` stays untouched
  const needsEnd = scenario.camera.some(
    (k) =>
      k.target.kind === 'place' &&
      (k.target.place === 'groessteStadt' || k.target.place === 'land'),
  );
  const endState =
    needsEnd && scenario.format === 'zeitraffer'
      ? advanceTo(state, { turn: scenario.roundTo + 1, slot: 0 })
      : state;
  const keyframes: ResolvedKeyframe[] = resolveKeyframes(scenario.camera, state, endState);
  let frameCount = 0;
  const total = scenario.totalFrames;
  return {
    totalFrames: total,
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
      if (scenario.format !== 'zeitraffer') return false;
      const next = advanceTo(
        state,
        turnTarget(frameCount, total, scenario.roundFrom, scenario.roundTo, scenario.civCount),
      );
      const changed = next !== state;
      state = next;
      return changed;
    },
    hash: () => stateHash(state),
  };
}
