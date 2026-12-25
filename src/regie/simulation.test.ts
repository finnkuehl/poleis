import { describe, expect, it } from 'vitest';
import { takeAiTurn } from '../ai';
import { applyAction } from '../core/actions';
import { createGameState } from '../core/state';
import { advanceTo, playTurn, stateHash, type RawEvent } from './simulation';

function game() {
  return createGameState('3', { settings: { aiCount: 1, mapSize: 'small' } });
}

describe('advanceTo / playTurn', () => {
  it('gives the same state with and without an event callback', () => {
    const target = { turn: 4, slot: 0 };
    const batches: RawEvent[][] = [];
    const a = advanceTo(game(), target);
    const b = advanceTo(game(), target, (events) => batches.push(events));
    expect(stateHash(b)).toBe(stateHash(a));
    for (const batch of batches) expect(batch.length).toBeGreaterThan(0);
  });

  it('reports a cityFounded event and matches the plain loop', () => {
    let state = game();
    let plain = game();
    const found: RawEvent[] = [];
    for (let i = 0; i < 40 && found.length === 0; i++) {
      const turn = playTurn(state);
      expect(turn.ok).toBe(true);
      state = turn.state;
      found.push(...turn.events.filter((e) => e.type === 'cityFounded'));
      const played = takeAiTurn(plain, plain.currentPlayer);
      const ended = applyAction(played, { type: 'endTurn' });
      if (!ended.ok) throw new Error('endTurn failed');
      plain = ended.state;
    }
    expect(found.length).toBeGreaterThan(0);
    expect(stateHash(state)).toBe(stateHash(plain));
  });
});
