import { describe, expect, it } from 'vitest';
import { hexToPixel, type Hex } from '../core/hex';
import { createGameState, type GameState, type Unit } from '../core/state';
import { hexSize } from '../render/config';
import { buildBeats, frameAt, traceRounds, type Beat, type Substep } from './moment';
import { advanceTo, stateHash, type RawEvent } from './simulation';

function game(): GameState {
  return createGameState('3', { settings: { aiCount: 1, mapSize: 'small' } });
}

describe('traceRounds', () => {
  it('ends exactly where advanceTo ends, chains its substeps and is deterministic', () => {
    const start = game();
    const a = traceRounds(start, 3);
    const b = traceRounds(start, 3);
    expect(stateHash(a.end)).toBe(stateHash(advanceTo(start, { turn: 4, slot: 0 })));
    expect(a.turns.map((t) => t.map((s) => stateHash(s.after)))).toEqual(
      b.turns.map((t) => t.map((s) => stateHash(s.after))),
    );
    expect(a.turns.length).toBe(6);
    for (const turn of a.turns) {
      expect(turn[turn.length - 1].action).toBeNull();
      for (let j = 0; j + 1 < turn.length; j++) {
        expect(stateHash(turn[j].after)).toBe(stateHash(turn[j + 1].before));
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Synthetic data
// ---------------------------------------------------------------------------------------------

const H1: Hex = { q: 2, r: 2 };
const H2: Hex = { q: 3, r: 2 };
const H3: Hex = { q: 4, r: 2 };

function unit(id: number, owner: number, hex: Hex): Unit {
  return {
    id,
    type: 'spearman',
    owner,
    hex,
    hp: 10,
    movesLeft: 2,
    hasMoved: false,
    acted: false,
    attacked: false,
    capturing: null,
    order: null,
    aboard: null,
  };
}

/** A clean copy of the base state with exactly these units. */
function withUnits(units: Unit[]): GameState {
  const s = structuredClone(game());
  s.units = units;
  s.events = [];
  return s;
}

function step(
  action: Substep['action'],
  before: GameState,
  after: GameState,
  events: RawEvent[] = [],
): Substep {
  return { player: 0, action, before, after, events };
}

describe('buildBeats', () => {
  it('turns a move action into a move beat and adds a rest beat after the end of the turn', () => {
    const s0 = withUnits([unit(100, 0, H1)]);
    const s1 = withUnits([unit(100, 0, H2)]);
    const beats = buildBeats([
      [step({ type: 'move', unitId: 100, to: H2 }, s0, s1), step(null, s1, s1)],
    ]);
    expect(beats.map((b) => b.kind)).toEqual(['move', 'rest']);
    expect(beats[0].state).toBe(s1);
    expect(beats[0].glides).toEqual([{ unitId: 100, from: H1, to: H2 }]);
    expect(beats[0].weight).toBe(1.5);
    expect(beats[1].weight).toBe(0.5);
    expect(beats[1].glides).toEqual([]);
  });

  it('merges consecutive actions into one move beat', () => {
    const s0 = withUnits([unit(100, 0, H1)]);
    const s1 = withUnits([unit(100, 0, H2)]);
    const s2 = withUnits([unit(100, 0, H3)]);
    const beats = buildBeats([
      [
        step({ type: 'move', unitId: 100, to: H2 }, s0, s1),
        step({ type: 'move', unitId: 100, to: H3 }, s1, s2),
        step(null, s2, s2),
      ],
    ]);
    expect(beats.map((b) => b.kind)).toEqual(['move', 'rest']);
    expect(beats[0].glides).toEqual([{ unitId: 100, from: H1, to: H3 }]);
  });

  it('shows an attack with a kill on the before-state, with the skull label and a fade', () => {
    const before = withUnits([unit(100, 0, H1), unit(101, 1, H2)]);
    const after = withUnits([unit(100, 0, H1)]);
    const event: RawEvent = {
      type: 'attack',
      turn: 1,
      attacker: 0,
      defender: 1,
      attackerUnit: 'spearman',
      defenderUnit: 'spearman',
      hex: H2,
      damage: 3,
      counter: 2,
      defenderKilled: true,
      attackerKilled: false,
      seenBy: [0, 1],
    };
    const beats = buildBeats([
      [step({ type: 'attack', unitId: 100, targetId: 101 }, before, after, [event])],
    ]);
    expect(beats).toHaveLength(1);
    const beat = beats[0];
    expect(beat.kind).toBe('attack');
    expect(beat.state).toBe(before);
    expect(beat.fades).toEqual([101]);
    expect(beat.strikes).toHaveLength(1);
    expect(beat.strikes[0].label).toContain('☠');
    expect(beat.strikes[0].counterLabel).toContain('2');
    expect(beat.strikes[0].counterLabel).not.toContain('☠');
    expect(beat.strikes[0].from).toEqual(H1);
    expect(beat.strikes[0].attackerUnit).toBe(100);
    expect(beat.text).not.toBe('');
    expect(beat.focus).toEqual(H2);
  });

  it('orders the end of a turn: shot, capture, move, rest', () => {
    const before = withUnits([unit(100, 0, H1), unit(101, 1, H3)]);
    const after = withUnits([unit(100, 0, H2)]);
    const city = after.cities[0];
    const owned = after.tileCity.filter((id) => id === city.id).length;
    expect(owned).toBeGreaterThan(0);
    const events: RawEvent[] = [
      {
        type: 'defenseShot',
        turn: 1,
        shooter: 0,
        victim: 1,
        source: 'city',
        unit: 'spearman',
        hex: H3,
        damage: 10,
        killed: true,
        seenBy: [0, 1],
      },
      {
        type: 'cityCaptured',
        turn: 1,
        by: 0,
        from: 1,
        cityId: city.id,
        hex: city.center,
        seenBy: [0, 1],
      },
    ];
    const beats = buildBeats([[step(null, before, after, events)]]);
    expect(beats.map((b) => b.kind)).toEqual(['attack', 'capture', 'move', 'rest']);
    const [shot, capture, move, rest] = beats;
    expect(shot.state).toBe(before);
    expect(shot.strikes[0].target).toEqual(H3);
    expect(shot.strikes[0].attackerUnit).toBeNull();
    expect(shot.strikes[0].from).toEqual(city.center);
    expect(shot.fades).toEqual([101]);
    expect(capture.state).toBe(after);
    expect(capture.holds).toEqual([{ unitId: 100, at: H1 }]);
    expect(capture.flashes).toHaveLength(1);
    expect(capture.flashes[0].tiles).toHaveLength(owned);
    expect(capture.spots).toEqual([city.center]);
    expect(move.state).toBe(after);
    expect(move.glides).toEqual([{ unitId: 100, from: H1, to: H2 }]);
    expect(rest.text).toBe('');
  });
});

describe('frameAt', () => {
  const s0 = withUnits([unit(100, 0, H1), unit(101, 1, H3)]);
  const s1 = withUnits([unit(100, 0, H2)]);
  const end = withUnits([unit(100, 0, H3)]);
  const move: Beat = {
    kind: 'move',
    weight: 2,
    state: s1,
    glides: [{ unitId: 100, from: H1, to: H3 }],
    holds: [],
    fades: [],
    strikes: [],
    flashes: [],
    spots: [],
    text: '',
    focus: null,
  };
  const attack: Beat = {
    ...move,
    kind: 'attack',
    weight: 2,
    state: s0,
    glides: [],
    fades: [101],
    strikes: [{ from: H1, attackerUnit: 100, target: H3, label: 'x', counterLabel: null }],
    text: 'Hit',
    focus: H3,
  };
  const px = (h: Hex) => hexToPixel(h, hexSize);

  it('starts the first beat at u = 0 and moves a glide between from and to', () => {
    const first = frameAt([move, attack], end, 0, 100);
    expect(first.state).toBe(s1);
    expect(first.units).toEqual([{ id: 100, x: px(H1).x, y: px(H1).y, alpha: 1 }]);
    const mid = frameAt([move, attack], end, 25, 100); // p = 1 of 4 -> u = 0.5 of the move
    expect(mid.units[0].x).toBeCloseTo((px(H1).x + px(H3).x) / 2);
  });

  it('returns the plain end state after the last frame and for no beats', () => {
    for (const f of [frameAt([move], end, 100, 100), frameAt([], end, 3, 100)]) {
      expect(f.state).toBe(end);
      expect(f.units).toEqual([]);
      expect(f.targets).toEqual([]);
      expect(f.rings).toEqual([]);
      expect(f.fills).toEqual([]);
      expect(f.scene).toBeNull();
    }
  });

  it('shows the damage label from u = 0.25 and fades after the middle', () => {
    // The attack beat spans frames 50-100 of 100 (p = 2 to 4)
    expect(frameAt([move, attack], end, 55, 100).targets).toEqual([]); // u = 0.1
    const labelled = frameAt([move, attack], end, 65, 100); // u = 0.3
    expect(labelled.targets).toEqual([{ hex: H3, label: 'x' }]);
    expect(labelled.scene).toEqual({ art: 'attack', text: 'Hit', x: expect.any(Number), y: 2 });
    const fadeAlpha = (frame: number) =>
      frameAt([move, attack], end, frame, 100).units.find((u) => u.id === 101)?.alpha;
    expect(fadeAlpha(70)).toBe(1); // u = 0.4
    expect(fadeAlpha(90)).toBeLessThan(1); // u = 0.8
  });

  it('lunges the attacker toward the target and back', () => {
    const lunge = frameAt([attack], end, 20, 100); // u = 0.2 (of 100 frames, one beat)
    const a = lunge.units.find((u) => u.id === 100);
    expect(a).toBeDefined();
    expect(a?.x).toBeGreaterThan(px(H1).x);
    expect(a?.x).toBeLessThan(px(H3).x);
    const back = frameAt([attack], end, 60, 100).units.find((u) => u.id === 100);
    expect(back?.x).toBeCloseTo(px(H1).x);
  });

  it('is a pure function of its arguments', () => {
    expect(frameAt([move, attack], end, 37, 100)).toEqual(frameAt([move, attack], end, 37, 100));
  });
});
