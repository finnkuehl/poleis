import { describe, expect, it } from 'vitest';
import { playAiTurns } from '../ai/play';
import { applyAction, type Action } from './actions';
import { eliminatePlayers } from './rules';
import { checkEliminationResult } from './rules/victory';
import { createGameState, newsOf, type GameEvent, type GameState } from './state';
import { endTurn } from './turn';

const humans2 = [
  { name: 'Ada', color: 2 },
  { name: 'Ben', color: 0 },
];

function act(s: GameState, a: Action): GameState {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`Action failed: ${r.error.code}`);
  return r.state;
}

const note = (turn: number): GameEvent => ({ type: 'eliminated', turn, player: 3, seenBy: [0, 1] });

describe('createGameState with several humans', () => {
  const s = createGameState('hot', { settings: { aiCount: 2, humans: humans2 } });

  it('humans take ids 0 and 1, the AIs 2 and 3 with the remaining colors', () => {
    expect(s.players.map((p) => p.isHuman)).toEqual([true, true, false, false]);
    expect(s.players.slice(0, 2).map((p) => [p.name, p.color])).toEqual([
      ['Ada', 2],
      ['Ben', 0],
    ]);
    expect(s.players.slice(2).map((p) => p.color)).toEqual([1, 3]);
    expect(s.players[2].civ).not.toBeNull();
  });

  it('every player has an own start city and an own explored map', () => {
    expect(s.cities).toHaveLength(4);
    const hexes = new Set(s.cities.map((c) => `${c.center.q},${c.center.r}`));
    expect(hexes.size).toBe(4);
    s.players.forEach((_, i) => expect(s.cities.find((c) => c.owner === i)).toBeDefined());
    expect(s.players[0].explored).not.toEqual(s.players[1].explored);
    expect(s.players.every((p) => p.eventsSeen === 0)).toBe(true);
    expect(s.currentPlayer).toBe(0);
  });

  it('clamps: 4 humans leave no room for AIs, 2 humans leave 2', () => {
    const humans = [0, 1, 2, 3].map((color) => ({ name: `P${color}`, color }));
    const four = createGameState('hot', { settings: { aiCount: 3, humans } });
    expect(four.players).toHaveLength(4);
    expect(four.players.every((p) => p.isHuman)).toBe(true);
    const many = createGameState('hot', {
      settings: { aiCount: 3, humans: [...humans, { name: 'X', color: 0 }] },
    });
    expect(many.players).toHaveLength(4);
    const two = createGameState('hot', { settings: { aiCount: 3, humans: humans.slice(0, 2) } });
    expect(two.players).toHaveLength(4);
    // 2 humans + 3 AIs asked = 2 AIs play; the settings say so.
    expect(two.settings.aiCount).toBe(2);
    expect(four.settings.aiCount).toBe(0);
  });

  it('duplicate colors: later humans take the lowest free one', () => {
    const d = createGameState('hot', {
      settings: {
        aiCount: 1,
        humans: [
          { name: 'a', color: 1 },
          { name: 'b', color: 1 },
          { name: 'c', color: 0 },
        ],
      },
    });
    expect(d.players.map((p) => p.color)).toEqual([1, 0, 2, 3]);
    expect(new Set(d.players.map((p) => p.color)).size).toBe(4);
  });

  it('test mode uses only the first human', () => {
    const t = createGameState('hot', { sandbox: true, settings: { humans: humans2 } });
    expect(t.players.filter((p) => p.isHuman)).toHaveLength(1);
    expect(t.players).toHaveLength(2);
  });

  it('one human: start and AI colors do not depend on the new code paths', () => {
    for (const seed of ['1', '7', 'abc']) {
      const a = createGameState(seed, {
        settings: { aiCount: 2, humans: [{ name: '', color: 1 }] },
      });
      expect(a.players.map((p) => p.id)).toEqual([0, 1, 2]);
      expect(a.players.map((p) => p.color)).toEqual([1, 0, 2]);
      expect(a.cities.map((c) => c.owner)).toEqual([0, 1, 2]);
      expect(a.buildings[0]).toMatchObject({ id: 1, owner: 0, type: 'cityCenter' });
    }
  });

  it('is deterministic with the same actions', () => {
    const run = () => {
      let g = createGameState('det', { settings: { aiCount: 2, humans: humans2 } });
      g = act(g, { type: 'endTurn' });
      g = act(g, { type: 'endTurn' });
      return playAiTurns(g);
    };
    expect(run()).toEqual(run());
  });
});

describe('turn passing with several humans', () => {
  it('human 0 ends -> human 1; human 1 ends -> the AIs play and human 0 is up', () => {
    let s = createGameState('turns', { settings: { aiCount: 2, humans: humans2 } });
    s = act(s, { type: 'endTurn' });
    expect(s.currentPlayer).toBe(1);
    expect(s.turn).toBe(1);
    expect(playAiTurns(s)).toBe(s);
    s = act(s, { type: 'endTurn' });
    expect(s.currentPlayer).toBe(2);
    s = playAiTurns(s);
    expect(s.currentPlayer).toBe(0);
    expect(s.turn).toBe(2);
  });

  it('a human who is out is skipped; the game goes on', () => {
    let s = createGameState('out', { settings: { aiCount: 1, humans: humans2 } });
    s.cities = s.cities.filter((c) => c.owner !== 1);
    s.buildings = s.buildings.filter((b) => b.owner !== 1);
    eliminatePlayers(s, 0);
    checkEliminationResult(s);
    expect(s.players[1].alive).toBe(false);
    expect(s.result).toBeNull();
    s = endTurn(s);
    expect(s.currentPlayer).toBe(2);
    s = playAiTurns(s);
    expect(s.currentPlayer).toBe(0);
    s = endTurn(s);
    expect(s.currentPlayer).toBe(2);
  });

  it('all humans out -> eliminated; AIs stop playing', () => {
    const s = createGameState('out', { settings: { aiCount: 1, humans: humans2 } });
    s.players[0].alive = false;
    checkEliminationResult(s);
    expect(s.result).toBeNull();
    s.players[1].alive = false;
    checkEliminationResult(s);
    expect(s.result).toMatchObject({ winner: null, reason: 'eliminated' });
    const t = { ...s, currentPlayer: 2 };
    expect(playAiTurns(t)).toBe(t);
  });
});

describe('news per human', () => {
  function twoHumans(): GameState {
    return createGameState('news', { settings: { aiCount: 0, humans: humans2 } });
  }

  it('each human sees what happened since their own last turn', () => {
    let s = twoHumans();
    s.events.push(note(1));
    s = endTurn(s); // human 0 ends: has seen the event, human 1 has not
    expect(s.currentPlayer).toBe(1);
    expect(newsOf(s, 1)).toHaveLength(1);
    expect(newsOf(s, 0)).toHaveLength(0);
    s = endTurn(s); // human 1 ends: both have seen it, it is pruned
    expect(s.events).toHaveLength(0);
    expect(s.players.map((p) => p.eventsSeen)).toEqual([0, 0]);
  });

  it('an event made in human 0 turn is not shown to human 0 again', () => {
    let s = twoHumans();
    s = endTurn(s);
    s.events.push(note(1)); // happens during human 1's turn
    s = endTurn(s);
    expect(s.currentPlayer).toBe(0);
    expect(newsOf(s, 0)).toHaveLength(1);
    s = endTurn(s);
    s = endTurn(s);
    expect(newsOf(s, 0)).toHaveLength(0);
    expect(s.events).toHaveLength(0);
  });

  it('keeps events until the slower human has seen them; dead humans do not block', () => {
    let s = twoHumans();
    s.events.push(note(1), note(2));
    s = endTurn(s);
    expect(s.events).toHaveLength(2);
    expect(s.players[0].eventsSeen).toBe(2);
    s.players[1].alive = false;
    s.currentPlayer = 0;
    s = endTurn(s);
    expect(s.events).toHaveLength(0);
  });

  it('with one human the events are cleared when the human ends the turn', () => {
    let s = createGameState('news', { settings: { aiCount: 1 } });
    s.events.push(note(1));
    expect(newsOf(s, 0)).toHaveLength(1);
    s = endTurn(s);
    expect(s.events).toHaveLength(0);
    expect(s.players[0].eventsSeen).toBe(0);
  });
});
