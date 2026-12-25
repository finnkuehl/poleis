// Pure game simulation of the director mode: all civilizations are played by the AI.
import { takeAiTurn } from '../ai';
import { applyAction } from '../core/actions';
import type { Hex } from '../core/hex/coords';
import { createGameState, type GameEvent, type GameState, type PlayerId } from '../core/state';
import type { CityLevel } from '../data';
import type { TurnTarget } from './schedule';
import type { Scenario } from './scenario';

/** A game event, plus the city level-ups (which the core does not report as events). */
export type RawEvent =
  | GameEvent
  | {
      type: 'cityAdvanced';
      turn: number;
      player: PlayerId;
      cityId: number;
      hex: Hex;
      level: CityLevel;
    };

/**
 * Fresh game; for every format except "kartenflug" it is silently played up to the start of
 * round `roundFrom`. `onEvents` gets the events of every played turn.
 */
export function createRegieState(
  scenario: Scenario,
  onEvents?: (events: RawEvent[]) => void,
): GameState {
  const state = createGameState(scenario.seedText, {
    settings: { aiCount: scenario.civCount - 1, mapSize: scenario.mapSize },
  });
  if (scenario.format === 'kartenflug') return state;
  return advanceTo(state, { turn: scenario.roundFrom, slot: 0 }, onEvents);
}

function isBefore(state: GameState, target: TurnTarget): boolean {
  if (state.turn !== target.turn) return state.turn < target.turn;
  const index = state.players.findIndex((p) => p.id === state.currentPlayer);
  return index < target.slot;
}

/** One civilization's whole turn: AI actions, then endTurn. `events` in the order they happened. */
export function playTurn(state: GameState): {
  state: GameState;
  events: RawEvent[];
  stuck: boolean;
  ok: boolean;
} {
  const played = takeAiTurn(state, state.currentPlayer);
  const events: RawEvent[] = played.events.slice(state.events.length);
  for (const city of played.cities) {
    const before = state.cities.find((c) => c.id === city.id);
    if (before && before.level !== city.level) {
      events.push({
        type: 'cityAdvanced',
        turn: state.turn,
        player: city.owner,
        cityId: city.id,
        hex: city.center,
        level: city.level,
      });
    }
  }
  const ended = applyAction(played, { type: 'endTurn' });
  if (!ended.ok) return { state, events, stuck: false, ok: false };
  const wasHuman = state.players.find((p) => p.id === state.currentPlayer)?.isHuman ?? false;
  // The human's end turn clears the event list, so everything in it is new.
  events.push(...(wasHuman ? ended.state.events : ended.state.events.slice(played.events.length)));
  const stuck =
    ended.state.turn === state.turn && ended.state.currentPlayer === state.currentPlayer;
  return { state: ended.state, events, stuck, ok: true };
}

/** Plays AI turns until the state has reached `target` (or the game is over). */
export function advanceTo(
  start: GameState,
  target: TurnTarget,
  onEvents?: (events: RawEvent[]) => void,
): GameState {
  let state = start;
  while (state.result === null && isBefore(state, target)) {
    const turn = playTurn(state);
    if (!turn.ok) break;
    // Keep the new state first: at the turn limit the game ends without moving on (result set)
    state = turn.state;
    if (onEvents && turn.events.length > 0) onEvents(turn.events);
    // Guard against endless loops: the turn or the current player must change
    if (turn.stuck) break;
  }
  return state;
}

/** Stable checksum (cyrb53) of the whole state as a hex string; no crypto API needed. */
export function stateHash(state: GameState): string {
  const text = JSON.stringify(state);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}
