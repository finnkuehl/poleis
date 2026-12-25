import { describe, expect, it } from 'vitest';
import { offsetToAxial } from '../core/hex/coords';
import { createGameState } from '../core/state';
import { buildEventLog, rawEventHex, rawEventText, regieCivName } from './events';
import type { RawEvent } from './simulation';

const state = createGameState('7', { settings: { aiCount: 2, mapSize: 'small' } });
const h = (col: number, row: number) => offsetToAxial({ col, row });

function attack(turn: number, col: number, row: number, killed = false): RawEvent {
  return {
    type: 'attack',
    turn,
    attacker: 0,
    defender: 1,
    attackerUnit: 'hoplite',
    defenderUnit: 'hoplite',
    hex: h(col, row),
    damage: 5,
    counter: 2,
    defenderKilled: killed,
    attackerKilled: false,
    seenBy: [],
  };
}

describe('regieCivName', () => {
  it('names AIs by civ and the human slot by the first free civ', () => {
    const names = state.players.map((p) => regieCivName(state, p.id));
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((n) => n.length > 0)).toBe(true);
    expect(regieCivName(state, 99)).toBe('');
  });
});

describe('buildEventLog', () => {
  const city = state.cities[0];
  it('maps each kind', () => {
    const raw: RawEvent[] = [
      attack(1, 5, 5),
      attack(2, 20, 20, true),
      {
        type: 'towerAttack',
        turn: 3,
        attacker: 0,
        defender: 1,
        attackerUnit: 'hoplite',
        hex: h(2, 2),
        damage: 3,
        destroyed: true,
        seenBy: [],
      },
      {
        type: 'defenseShot',
        turn: 4,
        shooter: 1,
        victim: 0,
        source: 'city',
        unit: 'hoplite',
        hex: h(8, 8),
        damage: 3,
        killed: true,
        seenBy: [],
      },
      {
        type: 'cityCaptured',
        turn: 5,
        by: 1,
        from: 0,
        cityId: city.id,
        hex: city.center,
        seenBy: [],
      },
      { type: 'cityFounded', turn: 6, by: 1, cityId: city.id, hex: city.center, seenBy: [] },
      {
        type: 'cityAdvanced',
        turn: 7,
        player: 0,
        cityId: city.id,
        hex: city.center,
        level: 'polis',
      },
      {
        type: 'cityAdvanced',
        turn: 8,
        player: 0,
        cityId: city.id,
        hex: city.center,
        level: 'metropolis',
      },
      { type: 'wonderStarted', turn: 9, player: 2, hex: h(3, 3), seenBy: [] },
      { type: 'wonderCompleted', turn: 10, player: 2, hex: h(3, 3), seenBy: [] },
    ];
    const log = buildEventLog(raw, state);
    expect(log.map((e) => [e.art, e.gewicht])).toEqual([
      ['kampf', 0.2],
      ['einheitVernichtet', 0.55],
      ['wachturmZerstoert', 0.6],
      ['einheitVernichtet', 0.5],
      ['stadtErobert', 0.9],
      ['stadtGegruendet', 0.4],
      ['stadtAufstieg', 0.5],
      ['stadtAufstieg', 0.65],
      ['weltwunderBegonnen', 0.5],
      ['weltwunderFertig', 0.95],
    ]);
    expect(log[0].zivilisationen).toEqual([0, 1]);
    expect(log[0].x).toBe(5);
    expect(log[0].y).toBe(5);
    expect(log[0].text).toContain(regieCivName(state, 0));
    expect(log[4].staedte).toEqual([{ id: city.id, name: expect.any(String) }]);
    expect(log[8].zivilisationen).toEqual([2]);
    expect(log[6].text).toContain('polis');
  });

  it('has unique ids, sorted by round, plain JSON', () => {
    const log = buildEventLog([attack(3, 1, 1), attack(1, 20, 20), attack(1, 30, 30)], state);
    expect(log.map((e) => e.runde)).toEqual([1, 1, 3]);
    expect(new Set(log.map((e) => e.id)).size).toBe(log.length);
    expect(log[0].id).toBe('r1-kampf-1');
    expect(log[1].id).toBe('r1-kampf-2');
    expect(JSON.parse(JSON.stringify(log))).toEqual(log);
  });

  it('merges 3 nearby fights in consecutive rounds into a battle', () => {
    const log = buildEventLog(
      [attack(1, 10, 10), attack(2, 11, 10, true), attack(3, 10, 11)],
      state,
    );
    expect(log).toHaveLength(1);
    expect(log[0].art).toBe('schlacht');
    expect(log[0].runde).toBe(1);
    expect(log[0].rundeBis).toBe(3);
    expect(log[0].zivilisationen).toEqual([0, 1]);
    expect(log[0].gewicht).toBe(0.62);
  });

  it('keeps 2 fights single and far-apart fights apart', () => {
    expect(buildEventLog([attack(1, 10, 10), attack(2, 11, 10)], state)).toHaveLength(2);
    const far = buildEventLog([attack(1, 2, 2), attack(1, 20, 20), attack(1, 30, 2)], state);
    expect(far.every((e) => e.art === 'kampf')).toBe(true);
  });

  it('puts an elimination at the capture', () => {
    const capture: RawEvent = {
      type: 'cityCaptured',
      turn: 4,
      by: 1,
      from: 2,
      cityId: city.id,
      hex: h(6, 7),
      seenBy: [],
    };
    const [, out] = buildEventLog(
      [capture, { type: 'eliminated', turn: 4, player: 2, seenBy: [] }],
      state,
    );
    expect(out.art).toBe('zivilisationBesiegt');
    expect([out.x, out.y]).toEqual([6, 7]);
    expect(out.zivilisationen).toEqual([1, 2]);
    const lone = buildEventLog([{ type: 'eliminated', turn: 4, player: 2, seenBy: [] }], state)[0];
    expect(lone.zivilisationen).toEqual([2]);
    expect(lone.x).toBe(Math.floor(state.map.width / 2));
  });

  it('exposes text and hex of single raw events', () => {
    const e = attack(1, 4, 6);
    expect(rawEventText(e, state)).toContain(regieCivName(state, 1));
    expect(rawEventHex(e, state)).toEqual(h(4, 6));
    expect(rawEventHex({ type: 'eliminated', turn: 1, player: 1, seenBy: [] }, state)).toBeNull();
  });
});
