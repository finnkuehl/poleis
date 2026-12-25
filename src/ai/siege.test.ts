// Defending cities under the siege rules: the AI kills the unit capturing its city, keeps a
// threatened center occupied and holds its own captures.

import { describe, expect, it } from 'vitest';
import { distance, hexEquals, type Hex } from '../core/hex';
import { captureThreats, combatPreview } from '../core/rules';
import type { GameState } from '../core/state';
import { addCity, addUnit, at, makeTestState } from '../core/testing';
import { aiConfig, type UnitId } from '../data';
import { takeAiTurn } from './turn';
import type { Candidate } from './types';

const WAR = aiConfig.peaceUntilTurn + 5;
const PEACE = aiConfig.peaceUntilTurn - 5;
const AI_CENTER = at(2, 2);
const FOE_CENTER = at(12, 2);

/** The AI (player 0, Sparta) has a city on the left, the enemy (player 1) one on the right. */
function world(turn = WAR): GameState {
  const s = makeTestState(Array(5).fill('p'.repeat(15)));
  s.players[0].civ = 'sparta';
  s.players.push({
    id: 1,
    isHuman: true,
    civ: null,
    name: '',
    color: 1,
    alive: true,
    goods: { ...s.players[0].goods },
    explored: s.map.tiles.map(() => true),
    eventsSeen: 0,
  });
  s.turn = turn;
  addCity(s, AI_CENTER, { radius: 2 });
  addCity(s, FOE_CENTER, { owner: 1, radius: 2 });
  return s;
}

/** An enemy unit standing on the AI's city center and capturing it. */
function capturer(s: GameState, hp: number, type: UnitId = 'spearman'): number {
  const id = addUnit(s, type, AI_CENTER, { owner: 1, hp });
  s.units.find((u) => u.id === id)!.capturing = s.cities[0].id;
  return id;
}

function play(s: GameState): { state: GameState; log: Candidate[] } {
  const log: Candidate[] = [];
  const state = takeAiTurn(s, 0, { onAction: (c) => log.push(c) });
  return { state, log };
}

const unit = (s: GameState, id: number) => s.units.find((u) => u.id === id);
const attacksBy = (log: Candidate[], id: number) =>
  log.filter((c) => c.action?.type === 'attack' && c.action.unitId === id);
const onCenter = (s: GameState, h: Hex) => s.units.some((u) => hexEquals(u.hex, h));

describe('AI saves a city that is being captured', () => {
  it('two units kill the capturer, also when one attack alone is not favorable', () => {
    const s = world();
    const enemy = capturer(s, 6);
    const a = addUnit(s, 'spearman', at(1, 2), { hp: 7 });
    const b = addUnit(s, 'spearman', at(3, 2), { hp: 7 });
    const first = combatPreview(s, a, enemy);
    expect(first.defenderDies).toBe(false);
    expect(first.counter).toBeGreaterThan(first.damage);
    const { state, log } = play(s);
    expect(attacksBy(log, a).length + attacksBy(log, b).length).toBe(2);
    expect(unit(state, enemy)).toBeUndefined();
    expect(captureThreats(state, 0)).toEqual([]);
  });

  it('in peace time attacks the capturer and nothing else', () => {
    const s = world(PEACE);
    const enemy = capturer(s, 6);
    const bystander = addUnit(s, 'spearman', at(3, 1), { owner: 1, hp: 3 });
    addUnit(s, 'spearman', at(1, 2));
    addUnit(s, 'spearman', at(3, 2));
    const { state, log } = play(s);
    expect(unit(state, enemy)).toBeUndefined();
    expect(unit(state, bystander)!.hp).toBe(3);
    for (const c of log) {
      if (c.action?.type === 'attack') expect(c.action.targetId).toBe(enemy);
    }
  });

  it('walks up to it and attacks, also with a move order', () => {
    const s = world(PEACE);
    const enemy = capturer(s, 3);
    const a = addUnit(s, 'spearman', at(5, 2));
    unit(s, a)!.order = { to: at(9, 2), seenEnemies: [enemy] };
    expect(distance(unit(s, a)!.hex, AI_CENTER)).toBeGreaterThan(1);
    const { state, log } = play(s);
    expect(log.map((c) => c.action?.type)).toEqual(expect.arrayContaining(['move', 'attack']));
    expect(unit(state, enemy)).toBeUndefined();
  });

  it('a unit that would die without killing it does not attack', () => {
    const s = world();
    const enemy = capturer(s, 10);
    const a = addUnit(s, 'spearman', at(1, 2), { hp: 1 });
    expect(combatPreview(s, a, enemy).attackerDies).toBe(true);
    const { state, log } = play(s);
    expect(attacksBy(log, a)).toEqual([]);
    expect(unit(state, a)!.hp).toBe(1);
  });

  it('is deterministic', () => {
    const s = world();
    capturer(s, 10);
    addUnit(s, 'archer', at(0, 2));
    addUnit(s, 'spearman', at(5, 2));
    addUnit(s, 'hoplite', at(3, 2));
    expect(play(structuredClone(s)).state).toEqual(play(structuredClone(s)).state);
  });
});

describe('AI keeps a threatened center occupied', () => {
  it('a defender steps onto the empty center', () => {
    const s = world(PEACE);
    addUnit(s, 'spearman', at(5, 2), { owner: 1 });
    addUnit(s, 'spearman', at(1, 2));
    const { state } = play(s);
    expect(onCenter(state, AI_CENTER)).toBe(true);
  });

  it('the unit on the center stays there', () => {
    const s = world();
    addUnit(s, 'spearman', at(5, 2), { owner: 1 });
    const a = addUnit(s, 'spearman', AI_CENTER);
    const { state } = play(s);
    expect(unit(state, a)!.hex).toEqual(AI_CENTER);
  });

  it('without a threat nobody has to stand there', () => {
    const s = world();
    addUnit(s, 'spearman', at(1, 2));
    const { log } = play(s);
    expect(log.filter((c) => c.reason === 'occupy the city center')).toEqual([]);
  });
});

describe('AI holds a capture', () => {
  it('the capturing unit stays on the enemy center, even badly wounded', () => {
    for (const hp of [12, 1]) {
      const s = world();
      const a = addUnit(s, 'hoplite', FOE_CENTER, { hp });
      unit(s, a)!.capturing = s.cities[1].id;
      addUnit(s, 'spearman', at(11, 2), { owner: 1 });
      const { state } = play(s);
      expect(unit(state, a)!.hex).toEqual(FOE_CENTER);
    }
  });
});
