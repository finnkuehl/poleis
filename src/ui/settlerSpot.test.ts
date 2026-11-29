import { describe, expect, it } from 'vitest';
import { addCity, addUnit, at, makeTestState } from '../core/testing';
import { tileIndex } from '../core/map';
import { foundSpotVerdict } from './settlerSpot';

const ROWS = Array.from({ length: 5 }, () => 'p'.repeat(14));

function world() {
  const s = makeTestState(ROWS, { ownAll: false });
  addCity(s, at(1, 2), { radius: 1 });
  const id = addUnit(s, 'settler', at(2, 2));
  return { s, id };
}

describe('foundSpotVerdict', () => {
  it('accepts a far plains tile', () => {
    const { s, id } = world();
    expect(foundSpotVerdict(s, 0, id, at(8, 2))).toBe('ok');
  });
  it('rejects a tile too close to a known city', () => {
    const { s, id } = world();
    expect(foundSpotVerdict(s, 0, id, at(3, 2))).toBe('no');
  });
  it('says unknown for an unexplored tile and leaves the state alone', () => {
    const { s, id } = world();
    const player = s.players.find((p) => p.id === 0);
    if (player) player.explored[tileIndex(s.map, at(8, 2))] = false;
    expect(foundSpotVerdict(s, 0, id, at(8, 2))).toBe('unknown');
    expect(s.units.find((u) => u.id === id)?.hex).toEqual(at(2, 2));
  });
  it('does not reveal a hidden enemy city next to an explored tile', () => {
    const { s, id } = world();
    addCity(s, at(10, 2), { owner: 1, radius: 0 });
    const player = s.players.find((p) => p.id === 0);
    if (player) player.explored[tileIndex(s.map, at(10, 2))] = false;
    // (8,2) is only 2 tiles from the hidden city: with it the check would say "no".
    expect(foundSpotVerdict(s, 0, id, at(8, 2))).toBe('ok');
    if (player) player.explored[tileIndex(s.map, at(10, 2))] = true;
    expect(foundSpotVerdict(s, 0, id, at(8, 2))).toBe('no');
  });
  it('rejects a tile outside the map', () => {
    const { s, id } = world();
    expect(foundSpotVerdict(s, 0, id, at(40, 2))).toBe('no');
  });
});
