// TEST-ONLY helpers for the AI tests. Do not import this file from game code.

import { applyAction } from '../core/actions';
import { createGameState, type GameState, type PlayerId } from '../core/state';
import { playAiTurns } from './play';
import { takeAiTurn, type AiTurnStats } from './turn';

/**
 * CPU time of this test process in ms, so the speed check measures the AI's own work and not
 * the time the machine spends on other programs. Falls back to wall time outside Node.
 */
function cpuMs(): number {
  const proc = (globalThis as { process?: { cpuUsage?: () => { user: number; system: number } } })
    .process;
  const usage = proc?.cpuUsage?.();
  return usage ? (usage.user + usage.system) / 1000 : performance.now();
}

export interface SimulationResult {
  state: GameState;
  /** First round (1-based) in which each AI player owned a building of the type. */
  firstRound: (player: PlayerId, building: string) => number | null;
  applied: number;
  failed: number;
  /** Number of AI turns played and the time they took in milliseconds. */
  aiTurns: number;
  /** CPU time spent in the AI turns, in ms. */
  ms: number;
}

/**
 * Plays `rounds` rounds: the human only ends the turn, every AI plays with `takeAiTurn`.
 * `onRound(round, state)` is called after each round.
 */
export function simulate(
  seed: string,
  rounds: number,
  options: {
    aiCount?: number;
    /** Changes the new game before round 1 (e.g. gives the human some defenders). */
    setup?: (state: GameState) => void;
    onRound?: (round: number, state: GameState) => void;
  } = {},
): SimulationResult {
  let state = createGameState(seed, { settings: { aiCount: options.aiCount ?? 3 } });
  options.setup?.(state);
  const first = new Map<string, number>();
  let applied = 0;
  let failed = 0;
  let aiTurns = 0;
  let ms = 0;
  const stats = (s: AiTurnStats): void => {
    applied += s.applied;
    failed += s.failed;
    aiTurns += 1;
  };
  for (let round = 1; round <= rounds && !state.result; round++) {
    const ended = applyAction(state, { type: 'endTurn' });
    if (!ended.ok) throw new Error('the human could not end the turn');
    const started = cpuMs();
    state = playAiTurns(ended.state, (s, player) => takeAiTurn(s, player, { onStats: stats }));
    ms += cpuMs() - started;
    for (const b of state.buildings) {
      const k = `${b.owner}:${b.type}`;
      if (!first.has(k)) first.set(k, round);
    }
    options.onRound?.(round, state);
  }
  return {
    state,
    firstRound: (player, building) => first.get(`${player}:${building}`) ?? null,
    applied,
    failed,
    aiTurns,
    ms,
  };
}
