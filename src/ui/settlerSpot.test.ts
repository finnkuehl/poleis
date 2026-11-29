import { describe, expect, it } from 'vitest';
import { addCity, addUnit, at, makeTestState } from '../core/testing';
import { tileIndex } from '../core/map';
import { canFoundCityAt } from './settlerSpot';

const ROWS = ['pppppppppppp', 'pppppppppppp', 'pppppppppppp', 'pppppppppppp', 'pppppppppppp'];

function world() {
  const s = makeTestState(ROWS, { ownAll: false });
  addCity(s, at(1, 2), { radius: 1 });
  const player = s.players.find((p) => p.id === 0);
  if (player) player.explored = player.explored.map(() => true);
  const id = addUnit(s, 'settler', at(2, 2));
  return { s, id };
}

describe('canFoundCityAt', () => {
  it('accepts a far plains tile', () => {
    const { s, id } = world();
    expect(canFoundCityAt(s, 0, id, at(8, 2))).toBe(true);
  });
  it('rejects a tile too close to a city', () => {
    const { s, id } = world();
    expect(canFoundCityAt(s, 0, id, at(3, 2))).toBe(false);
  });
  it('rejects an unexplored tile and does not change the state', () => {
    const { s, id } = world();
    const player = s.players.find((p) => p.id === 0);
    if (player) player.explored[tileIndex(s.map, at(8, 2))] = false;
    expect(canFoundCityAt(s, 0, id, at(8, 2))).toBe(false);
    expect(s.units.find((u) => u.id === id)?.hex).toEqual(at(2, 2));
  });
  it('rejects a tile outside the map', () => {
    const { s, id } = world();
    expect(canFoundCityAt(s, 0, id, at(40, 2))).toBe(false);
  });
});
