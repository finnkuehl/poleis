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

  it('continues after the current unit and wraps around', () => {
    expect(orderWaitingUnits([u(1), u(2), u(3)], 1)).toEqual([2, 3, 1]);
    expect(orderWaitingUnits([u(1), u(2), u(3)], 3)).toEqual([1, 2, 3]);
    expect(orderWaitingUnits([u(1), u(2, false, true)], 1)).toEqual([2, 1]);
    expect(orderWaitingUnits([u(1)], 1)).toEqual([1]);
  });

  it('repeated presses visit every waiting unit', () => {
    const units = [u(1), u(2), u(3), u(7, true), u(9, false, true)];
    const seen: number[] = [];
    let current: number | undefined;
    for (let i = 0; i < 5; i++) {
      current = orderWaitingUnits(units, current)[0];
      seen.push(current);
    }
    expect(new Set(seen).size).toBe(5);
    expect(seen[0]).toBe(7); // settler on a city spot first
  });
});
