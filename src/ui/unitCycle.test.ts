import { describe, expect, it } from 'vitest';
import { orderWaitingUnits, type CycleCandidate } from './unitCycle';

const u = (id: number, onCitySpot = false, skipped = false): CycleCandidate => ({
  id,
  onCitySpot,
  skipped,
});

describe('orderWaitingUnits', () => {
  it('orders by id', () => {
    expect(orderWaitingUnits([u(3), u(1), u(2)])).toEqual([1, 2, 3]);
  });

  it('puts settlers on a city spot first', () => {
    expect(orderWaitingUnits([u(1), u(2), u(5, true), u(4, true)])).toEqual([4, 5, 1, 2]);
  });

  it('puts skipped units after all others, even settlers on a spot', () => {
    expect(orderWaitingUnits([u(1, false, true), u(2), u(3, true, true), u(4)])).toEqual([
      2, 4, 3, 1,
    ]);
  });

  it('moves the current unit to the end', () => {
    expect(orderWaitingUnits([u(1), u(2), u(3)], 1)).toEqual([2, 3, 1]);
    expect(orderWaitingUnits([u(1)], 1)).toEqual([1]);
  });
});
