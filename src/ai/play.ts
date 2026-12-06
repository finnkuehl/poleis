// Runs the AI turns of all AI civilizations after the human ended their turn.

import { applyAction } from '../core/actions';
import type { GameState, PlayerId } from '../core/state';
import { takeAiTurn } from './turn';

/**
 * While it is an AI civilization's turn (and a human is still in the game): lets
 * `takeTurn` play the turn (it sees the result of its own actions), then ends that turn.
 * Stops when an alive human is up. At most one turn per player per call. Pure like `applyAction`: returns the new state.
 */
export function playAiTurns(
  state: GameState,
  takeTurn: (state: GameState, player: PlayerId) => GameState = takeAiTurn,
): GameState {
  let current = state;
  for (let turns = 0; turns < state.players.length; turns++) {
    const humans = current.players.filter((p) => p.isHuman && p.alive);
    if (current.result || humans.length === 0 || humans.some((h) => h.id === current.currentPlayer))
      break;
    current = takeTurn(current, current.currentPlayer);
    const ended = applyAction(current, { type: 'endTurn' });
    if (!ended.ok) break;
    current = ended.state;
  }
  return current;
}
