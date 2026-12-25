import { describe, expect, it } from 'vitest';
import { createGameState, type GameEvent } from '../core/state';
import { cityName } from '../i18n/cityNames';
import { en } from '../i18n/en';
import { eventLines as allLines } from './eventText';

const hex = { q: 3, r: 3 };

const eventLines = (...args: Parameters<typeof allLines>) =>
  allLines(...args).map(({ text, kind }) => ({ text, kind }));

function stateWith(...events: GameEvent[]) {
  const state = createGameState('events', { settings: { aiCount: 2 } });
  state.events.push(...events);
  return state;
}

function civ(state: ReturnType<typeof stateWith>, id: number): string {
  return en.civs[state.players[id].civ ?? 'athens'];
}

const attack = (over: Partial<Extract<GameEvent, { type: 'attack' }>>): GameEvent => ({
  type: 'attack',
  turn: 5,
  attacker: 1,
  defender: 0,
  attackerUnit: 'hoplite',
  defenderUnit: 'scout',
  hex,
  damage: 4,
  counter: 0,
  defenderKilled: false,
  attackerKilled: false,
  seenBy: [0, 1],
  ...over,
});

describe('eventLines', () => {
  it('ignores events the viewer did not see', () => {
    expect(eventLines(stateWith(attack({ seenBy: [1, 2] })), 0)).toEqual([]);
  });

  it('reports an attack on the viewer as bad news', () => {
    const state = stateWith(attack({}));
    expect(eventLines(state, 0)).toEqual([
      { kind: 'error', text: `${civ(state, 1)}'s hoplite attacked your scout (−4 HP)` },
    ]);
  });

  it('reports a lost unit and a repelled attacker', () => {
    const lost = stateWith(attack({ defenderKilled: true }));
    expect(eventLines(lost, 0)[0].text).toBe(`${civ(lost, 1)}'s hoplite defeated your scout`);
    const repelled = stateWith(attack({ attackerKilled: true }));
    expect(eventLines(repelled, 0).map((l) => l.kind)).toEqual(['error', 'info']);
  });

  it('skips the viewer attacking and shows other civilizations fighting', () => {
    expect(eventLines(stateWith(attack({ attacker: 0, defender: 1 })), 0)).toEqual([]);
    const state = stateWith(attack({ attacker: 1, defender: 2, seenBy: [0, 1, 2] }));
    expect(eventLines(state, 0)).toEqual([
      {
        kind: 'info',
        text: `${civ(state, 1)}'s hoplite attacked ${civ(state, 2)}'s scout`,
      },
    ]);
  });

  it('reports captured cities by who is involved', () => {
    const base = { type: 'cityCaptured', turn: 5, cityId: 1, hex } as const;
    const lost = stateWith({ ...base, by: 1, from: 0, seenBy: [0, 1] });
    expect(eventLines(lost, 0)).toEqual([
      { kind: 'error', text: `${civ(lost, 1)} captured Argos` },
    ]);
    const won = stateWith({ ...base, by: 0, from: 1, seenBy: [0, 1] });
    // The viewer's own capture is reported by the turn summary, not here.
    expect(eventLines(won, 0)).toEqual([]);
    const other = stateWith({ ...base, by: 1, from: 2, seenBy: [0, 1, 2] });
    expect(eventLines(other, 0)[0].text).toBe(
      `${civ(other, 1)} captured Argos from ${civ(other, 2)}`,
    );
  });

  it('reports foundings, eliminations and wonders of others, not of the viewer', () => {
    const state2 = createGameState('events', { settings: { aiCount: 2 } });
    const state = stateWith(
      { type: 'cityFounded', turn: 5, by: 1, cityId: state2.cities[1].id, hex, seenBy: [0, 1] },
      { type: 'cityFounded', turn: 5, by: 0, cityId: 5, hex, seenBy: [0] },
      { type: 'eliminated', turn: 5, player: 2, seenBy: [0, 2] },
      { type: 'wonderStarted', turn: 5, player: 1, hex, seenBy: [0, 1, 2] },
      { type: 'wonderCompleted', turn: 5, player: 2, hex, seenBy: [0, 1, 2] },
      { type: 'wonderCompleted', turn: 5, player: 0, hex, seenBy: [0, 1, 2] },
    );
    expect(eventLines(state, 0)).toEqual([
      { kind: 'info', text: `${civ(state, 1)} founded ${cityName(state.cities[1].nameIndex)}` },
      { kind: 'info', text: `${civ(state, 2)} is out of the game` },
      { kind: 'info', text: `${civ(state, 1)} started a world wonder` },
      { kind: 'error', text: `${civ(state, 2)} completed its world wonder` },
    ]);
  });
});

describe('tower attack events', () => {
  const towerAttack = (over: Partial<Extract<GameEvent, { type: 'towerAttack' }>>): GameEvent => ({
    type: 'towerAttack',
    turn: 5,
    attacker: 1,
    defender: 0,
    attackerUnit: 'hoplite',
    hex,
    damage: 5,
    destroyed: false,
    seenBy: [0],
    ...over,
  });

  it('tells the owner about damage with a real minus sign', () => {
    const state = stateWith(towerAttack({}));
    const lines = eventLines(state, 0);
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toContain('\u22125 HP');
    expect(lines[0].text).not.toContain('-5');
  });

  it('tells the owner about a destroyed tower', () => {
    const state = stateWith(towerAttack({ destroyed: true }));
    expect(eventLines(state, 0)[0].text).toContain('destroyed your watchtower');
  });

  describe('defense shots at the viewer', () => {
    const shot = (over: Partial<Extract<GameEvent, { type: 'defenseShot' }>>): GameEvent => ({
      type: 'defenseShot',
      turn: 5,
      shooter: 1,
      victim: 0,
      source: 'tower',
      unit: 'scout',
      hex,
      damage: 2,
      killed: false,
      seenBy: [0, 1],
      ...over,
    });
    it('names the watchtower or the city', () => {
      const a = stateWith(shot({}));
      expect(eventLines(a, 0)).toEqual([
        { kind: 'error', text: `${civ(a, 1)}'s watchtower shot at your scout (−2 HP)` },
      ]);
      const b = stateWith(shot({ source: 'city', killed: true }));
      expect(eventLines(b, 0)).toEqual([
        { kind: 'error', text: `${civ(b, 1)}'s city shot your scout dead` },
      ]);
    });
  });
});

describe('combined events', () => {
  const base = { turn: 5, hex, seenBy: [0, 1, 2] };
  const shot = (
    shooter: number,
    victim: number,
    killed: boolean,
    q = 3,
  ): Extract<GameEvent, { type: 'defenseShot' }> => ({
    ...base,
    hex: { q, r: 3 },
    type: 'defenseShot',
    shooter,
    victim,
    source: 'city',
    unit: 'scout',
    damage: 2,
    killed,
  });
  const tower = (destroyed: boolean, q: number): GameEvent => ({
    ...base,
    type: 'towerAttack',
    attacker: 1,
    defender: 0,
    attackerUnit: 'hoplite',
    hex: { q, r: 0 },
    damage: 5,
    destroyed,
  });
  const texts = (...events: GameEvent[]) => eventLines(stateWith(...events), 0).map((l) => l.text);
  const name = (id: number) => civ(stateWith(), id);

  it('joins all attacks of one rival, with the losses', () => {
    const state = stateWith(
      attack({ defenderKilled: true, defenderUnit: 'hoplite' }),
      attack({ defenderKilled: true, defenderUnit: 'spearman' }),
      attack({}),
      attack({}),
      shot(1, 0, false),
    );
    expect(eventLines(state, 0)).toEqual([
      {
        kind: 'error',
        text: `${name(1)} attacked: you lost 1 hoplite and 1 spearman, 3 more hits`,
      },
    ]);
  });
  it('uses singular and plural for losses and hits', () => {
    expect(
      texts(
        attack({ defenderKilled: true, defenderUnit: 'spearman' }),
        attack({ defenderKilled: true, defenderUnit: 'spearman' }),
        attack({}),
      ),
    ).toEqual([`${name(1)} attacked: you lost 2 spearmen, 1 more hit`]);
    expect(texts(attack({}), attack({}))).toEqual([`${name(1)} attacked: 2 hits on your units`]);
  });
  it('names watchtowers, one line per rival', () => {
    expect(texts(tower(true, 1), attack({}))).toEqual([
      `${name(1)} attacked: 1 watchtower destroyed, 1 hit on your units`,
    ]);
    expect(texts(tower(false, 1), tower(false, 1))).toEqual([
      `${name(1)} attacked: watchtower hit`,
    ]);
    // A tower that was hit and then fell is only "destroyed".
    expect(texts(tower(false, 1), tower(true, 1))).toEqual([
      `${name(1)} attacked: 1 watchtower destroyed`,
    ]);
    expect(texts(attack({}), attack({ attacker: 2 }))).toHaveLength(2);
  });
  it('sums up the own defense', () => {
    const fell = attack({ attackerKilled: true });
    expect(texts(fell, shot(0, 1, true, 1), shot(0, 2, false, 2))).toContain(
      'Your defense killed 2 enemies and hit 1',
    );
    expect(texts(shot(0, 1, true, 1), shot(0, 2, true, 2))).toEqual([
      'Your defense killed 2 enemies',
    ]);
    expect(texts(shot(0, 1, false, 1), shot(0, 2, false, 2))).toEqual([
      'Your defense hit 2 enemies',
    ]);
    expect(texts(shot(0, 1, true, 1), shot(0, 1, false, 2))).toEqual([
      'Your defense killed 1 enemy and hit 1',
    ]);
    expect(texts(shot(0, 1, true))).toEqual(['Your city killed an enemy scout']);
  });
  it('counts a unit shot by city and tower as one enemy', () => {
    const tower = { ...shot(0, 1, false), source: 'tower' as const };
    expect(texts(shot(0, 1, false), tower)).toEqual(['Your defense hit 1 enemy']);
    expect(texts(shot(0, 1, false), { ...tower, killed: true })).toEqual([
      'Your defense killed 1 enemy',
    ]);
    // An attacker that fell on that tile's defender is another enemy.
    expect(texts(attack({ attackerKilled: true }), shot(0, 1, false), tower)).toContain(
      'Your defense killed 1 enemy and hit 1',
    );
  });
  it('gives one line per pair of fighting rivals', () => {
    expect(
      eventLines(
        stateWith(
          attack({ attacker: 1, defender: 2 }),
          attack({ attacker: 2, defender: 1 }),
          shot(2, 1, false),
        ),
        0,
      ),
    ).toEqual([{ kind: 'info', text: `${name(1)} and ${name(2)} are fighting` }]);
  });
});
