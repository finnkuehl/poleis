import { describe, expect, it } from 'vitest';
import { turnTarget } from './schedule';

describe('turnTarget', () => {
  it('starts at the first round and ends after the last', () => {
    expect(turnTarget(0, 1800, 1, 120, 3)).toEqual({ turn: 1, slot: 0 });
    expect(turnTarget(1800, 1800, 1, 120, 3)).toEqual({ turn: 121, slot: 0 });
    expect(turnTarget(0, 100, 5, 8, 2)).toEqual({ turn: 5, slot: 0 });
    expect(turnTarget(100, 100, 5, 8, 2)).toEqual({ turn: 9, slot: 0 });
  });

  it('never goes backwards and spreads turns evenly', () => {
    const total = 1800;
    let prev = -1;
    const perTurn = new Map<number, number>();
    for (let f = 0; f <= total; f++) {
      const { turn, slot } = turnTarget(f, total, 1, 120, 3);
      const units = turn * 3 + slot;
      expect(units).toBeGreaterThanOrEqual(prev);
      prev = units;
      perTurn.set(turn, (perTurn.get(turn) ?? 0) + 1);
    }
    // 1800 frames / 120 rounds = 15 frames per round
    for (let t = 1; t <= 120; t++) expect(perTurn.get(t)).toBe(15);
  });
});
