import { describe, expect, it } from 'vitest';
import { isStaleEndTurnTap } from './endTurnGuard';

describe('isStaleEndTurnTap', () => {
  it('accepts every tap before the first turn', () => {
    expect(isStaleEndTurnTap(100, null)).toBe(false);
  });
  it('ignores taps made while the turn was running (they arrive queued afterwards)', () => {
    expect(isStaleEndTurnTap(1200, 1500)).toBe(true);
    expect(isStaleEndTurnTap(1500, 1500)).toBe(true);
  });
  it('accepts a tap made after the turn finished', () => {
    expect(isStaleEndTurnTap(1501, 1500)).toBe(false);
  });
});
