import { describe, expect, it } from 'vitest';
import { addBuilding, addCity, addUnit, at, makeTestState } from '../testing';
import { wonderConfig } from '../../data';
import { economyOverview, workerSummary } from './economy';

const rows = Array.from({ length: 5 }, () => 'ppppp');

function setup(goods = {}, residents = 4) {
  const s = makeTestState(rows, { goods });
  addCity(s, at(0, 2), { radius: 6, residents });
  return s;
}

const flow = (o: ReturnType<typeof economyOverview>, good: string) =>
  o.goods.find((g) => g.good === good);

describe('economyOverview', () => {
  it('attributes a woodcutter + sawmill chain', () => {
    const s = setup({}, 8);
    addBuilding(s, 'woodcutter', at(1, 2));
    addBuilding(s, 'woodcutter', at(2, 2));
    addBuilding(s, 'sawmill', at(3, 2));
    const o = economyOverview(s, 0);
    const wood = flow(o, 'wood')!;
    expect(wood.produced).toEqual([{ source: 'woodcutter', amount: 6, count: 2 }]);
    expect(wood.consumed).toEqual([{ source: 'building', detail: 'sawmill', amount: 2, count: 1 }]);
    expect(wood.net).toBe(4);
    expect(wood.turnsLeft).toBeNull();
    const planks = flow(o, 'planks')!;
    expect(planks.produced).toEqual([{ source: 'sawmill', amount: 2, count: 1 }]);
    expect(planks.net).toBe(2);
  });

  it('residents eat fish or grain and the turns left are counted', () => {
    const s = setup({ fish: 7 }, 8); // 8 residents eat 4 food per turn
    const fish = flow(economyOverview(s, 0), 'fish')!;
    expect(fish.consumed).toEqual([
      { source: 'residents', detail: undefined, amount: 4, count: 1 },
    ]);
    expect(fish.net).toBe(-4);
    expect(fish.turnsLeft).toBe(1);
  });

  it('unit upkeep is attributed to the units', () => {
    const s = setup({ grain: 20 }, 4);
    addUnit(s, 'spearman', at(1, 1));
    addUnit(s, 'spearman', at(2, 1));
    const grain = flow(economyOverview(s, 0), 'grain')!;
    expect(grain.consumed.find((c) => c.source === 'units')?.amount).toBe(2);
    expect(grain.consumed.find((c) => c.source === 'residents')).toBeDefined();
  });

  it('counts working, free and missing workers', () => {
    const s = setup({}, 4);
    addBuilding(s, 'farm', at(1, 2)); // 2 workers
    addBuilding(s, 'farm', at(2, 2)); // 2 workers
    addBuilding(s, 'mine', at(3, 2)); // needs 2, none left
    const w = economyOverview(s, 0).workers;
    expect(w).toMatchObject({ residents: 4, working: 4, free: 0, missing: 2 });
    expect(w.housing).toBeGreaterThan(0);
    const roomy = setup({}, 6);
    addBuilding(roomy, 'farm', at(1, 2));
    expect(economyOverview(roomy, 0).workers).toMatchObject({ working: 2, free: 4, missing: 0 });
  });

  it('does not change the real state', () => {
    const s = setup({ fish: 3 }, 6);
    addBuilding(s, 'woodcutter', at(1, 2));
    addUnit(s, 'spearman', at(1, 1));
    const before = structuredClone(s);
    economyOverview(s, 0);
    expect(s).toEqual(before);
  });

  it('skips goods without stock and flow', () => {
    const o = economyOverview(setup(), 0);
    expect(flow(o, 'ore')).toBeUndefined();
  });
});

describe('workerSummary', () => {
  it('does not count a completed wonder as missing workers', () => {
    const s = makeTestState(rows);
    addCity(s, at(0, 2), { radius: 6, residents: 0, level: 'metropolis' });
    const id = addBuilding(s, 'wonder', at(1, 2));
    const wonder = s.buildings.find((b) => b.id === id)!;
    wonder.progress = wonderConfig.buildTurns;
    expect(workerSummary(s, 0).missing).toBe(0);
  });
});

describe('economyOverview building rows', () => {
  it('has one row per type with counts, crews, flows and problems, grouped by category', () => {
    const s = setup({}, 3);
    addBuilding(s, 'house', at(0, 0));
    addBuilding(s, 'sawmill', at(3, 2));
    addBuilding(s, 'woodcutter', at(1, 2));
    addBuilding(s, 'woodcutter', at(2, 2));
    addBuilding(s, 'woodcutter', at(1, 3));
    const o = economyOverview(s, 0);
    const types = o.buildings.map((r) => r.type);
    expect(types).not.toContain('house');
    expect(types.indexOf('woodcutter')).toBeLessThan(types.indexOf('sawmill'));
    const wc = o.buildings.find((r) => r.type === 'woodcutter')!;
    expect(wc).toMatchObject({
      count: 3,
      active: 3,
      working: 3,
      workersAssigned: 3,
      workersNeeded: 3,
      produced: { wood: 9 },
      canPause: true,
      canWake: false,
    });
    const saw = o.buildings.find((r) => r.type === 'sawmill')!;
    expect(saw.problems.missingWorkers).toBe(1);
    expect(saw.working).toBe(0);
  });
  it('a paused building is not active and the + button works', () => {
    const s = setup({}, 4);
    addBuilding(s, 'woodcutter', at(1, 2));
    const id = addBuilding(s, 'woodcutter', at(2, 2));
    s.buildings.find((b) => b.id === id)!.paused = true;
    const wc = economyOverview(s, 0).buildings.find((r) => r.type === 'woodcutter')!;
    expect(wc).toMatchObject({ count: 2, active: 1, workersNeeded: 1, canPause: true });
    expect(wc.canWake).toBe(true);
    expect(wc.produced).toEqual({ wood: 3 });
  });
  it('a building without a road does not count as needing workers', () => {
    const s = setup({}, 6);
    addBuilding(s, 'farm', at(1, 2));
    addBuilding(s, 'farm', at(4, 4));
    const farm = economyOverview(s, 0).buildings.find((r) => r.type === 'farm')!;
    expect(farm).toMatchObject({ count: 2, active: 2, workersAssigned: 2, workersNeeded: 2 });
    expect(farm.problems.notConnected).toBe(1);
  });
});

describe('economyOverview unit pay', () => {
  it('books the full unit pay due (units plus queued ones), so a shortfall shows as a deficit', () => {
    const s = setup({ drachmas: 1 });
    const barracks = addBuilding(s, 'barracks', at(1, 2));
    addUnit(s, 'spearman', at(2, 2));
    s.training.push({ barracksId: barracks, unit: 'spearman', owner: 0 });
    const drachmas = flow(economyOverview(s, 0), 'drachmas')!;
    const pay = drachmas.consumed.find((c) => c.source === 'units');
    // One unit on the map and one in the queue, 1 drachma each, though only 1 is in stock.
    expect(pay?.amount).toBe(2);
    // The net is taxes minus the full pay, not capped by the 1 drachma in stock.
    const taxes = drachmas.produced.reduce((sum, p) => sum + p.amount, 0);
    expect(drachmas.net).toBe(taxes - 2);
  });
});
