import { describe, expect, it } from 'vitest';
import { distance } from '../core/hex';
import { addBuilding, addCity, at, makeTestState } from '../core/testing';
import type { GameState } from '../core/state';
import { aiConfig, BUILDINGS } from '../data';
import { buildContext } from './context';
import { GENERATORS } from './generators';
import { takeAiTurn } from './turn';
import { wonderCandidates } from './wonder';

const CENTER = at(2, 2);

/** A Metropolis whose territory is completely built over with houses, goods ready, wonder due. */
function fullCity(): GameState {
  const s = makeTestState(['ppppp', 'ppppp', 'ppppp', 'ppppp', 'ppppp'], {
    goods: { ...BUILDINGS.wonder.cost, wood: 10 },
  });
  addCity(s, CENTER, { level: 'metropolis', residents: 20, radius: 2 });
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const h = at(c, r);
      if (s.territory[s.map.width * r + c] === 0 && distance(h, CENTER) > 0) {
        addBuilding(s, 'house', h);
      }
    }
  }
  s.turn = aiConfig.wonderFromTurn;
  return s;
}

describe('AI makes room for the wonder', () => {
  it('demolishes the house closest to the city center when the land is full', () => {
    const s = fullCity();
    const [candidate] = wonderCandidates(buildContext(s, 0));
    expect(candidate?.action?.type).toBe('demolish');
    if (candidate?.action?.type !== 'demolish') return;
    expect(distance(candidate.action.hex, CENTER)).toBe(1);
  });

  it('does nothing before the wonder is due', () => {
    const s = fullCity();
    s.turn = aiConfig.wonderFromTurn - 1;
    expect(wonderCandidates(buildContext(s, 0))).toEqual([]);
  });

  it('does nothing while the goods are missing (no house is lost for nothing)', () => {
    const s = fullCity();
    s.players[0].goods.stone = 0;
    expect(wonderCandidates(buildContext(s, 0))).toEqual([]);
  });

  it('does nothing when a free tile is left', () => {
    const s = fullCity();
    const house = s.buildings.find((b) => b.type === 'house' && distance(b.hex, CENTER) === 1)!;
    s.buildings = s.buildings.filter((b) => b !== house);
    expect(wonderCandidates(buildContext(s, 0))).toEqual([]);
  });
});

describe('AI gives the freed tile to the wonder', () => {
  it.each(['athens', 'sparta'] as const)(
    '%s (wonder weight 0.6) with food short: one house goes, the wonder takes its tile',
    (civ) => {
      const s = fullCity();
      s.players[0].civ = civ;
      s.players[0].goods.drachmas = 5000;
      const done: string[] = [];
      takeAiTurn(s, 0, {
        onAction: (c) => {
          const a = c.action;
          if (a?.type === 'demolish') done.push('demolish');
          else if (a?.type === 'build') done.push(`build:${a.building}`);
        },
      });
      expect(done.filter((x) => x === 'demolish')).toHaveLength(1);
      expect(done[done.indexOf('demolish') + 1]).toBe('build:wonder');
    },
  );
});

describe('AI keeps the wonder goods', () => {
  /** A Metropolis with a working marketplace and a lot of stone. */
  function market(stone: number, turn: number): GameState {
    const s = makeTestState(['ppppp', 'ppppp', 'ppppp', 'ppppp', 'ppppp'], {
      goods: { stone },
    });
    addCity(s, CENTER, { level: 'metropolis', residents: 20, radius: 2 });
    addBuilding(s, 'marketplace', at(1, 2));
    s.turn = turn;
    return s;
  }
  const soldStone = (s: GameState) =>
    GENERATORS.flatMap((g) => g(buildContext(s, 0))).find((c) => c.key === 'sell:stone');

  it('sells surplus stone at first', () => {
    const sale = soldStone(market(100, 10));
    expect(sale?.cost?.stone).toBeGreaterThan(0);
  });

  it('does not sell below the wonder cost shortly before the wonder is due', () => {
    const turn = aiConfig.wonderFromTurn - aiConfig.wonderSaveLead;
    const sale = soldStone(market(100, turn));
    const wonderStone = BUILDINGS.wonder.cost.stone ?? 0;
    expect(100 - (sale?.cost?.stone ?? 0)).toBeGreaterThanOrEqual(wonderStone);
    expect(soldStone(market(wonderStone, turn))).toBeUndefined();
  });
});
