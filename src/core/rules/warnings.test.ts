import { describe, expect, it } from 'vitest';
import { addBuilding, addCity, addRoad, addUnit, at, makeTestState } from '../testing';
import { economyConfig } from '../../data';
import { endTurn } from '../turn';
import { housing } from './workers';
import { warnings } from './warnings';

const rows = Array.from({ length: 5 }, () => 'ppppp');
const kinds = (s: ReturnType<typeof makeTestState>) => warnings(s, 0).map((w) => w.kind);

/** A city with plenty of room, food and no problems. */
function healthy(residents = 2, goods = { grain: 50, wood: 20 }) {
  const s = makeTestState(rows, { goods });
  addCity(s, at(2, 2), { radius: 2, residents });
  addBuilding(s, 'house', at(1, 2));
  addBuilding(s, 'house', at(3, 2));
  return s;
}

describe('warnings', () => {
  it('is empty in a healthy state', () => {
    // Residents 2 fit easily into housing; one farmhand is not enough to be "idle".
    expect(warnings(healthy(), 0)).toEqual([]);
  });

  it('cityFull: residents have reached the housing', () => {
    // Full, but the residents have jobs (farms next to the city center), so none are idle.
    const s = makeTestState(rows, { goods: { grain: 5000, wood: 20 } });
    addCity(s, at(2, 2), { radius: 2, residents: 2 });
    addBuilding(s, 'farm', at(1, 2));
    addBuilding(s, 'farm', at(3, 2));
    s.cities[0].residents = housing(s, s.cities[0].id);
    expect(kinds(s)).not.toContain('idleWorkers');
    const w = warnings(s, 0).find((x) => x.kind === 'cityFull');
    expect(w).toMatchObject({ kind: 'cityFull', cityId: s.cities[0].id });
  });

  it('cityFull is not reported while many workers are idle (idleWorkers instead)', () => {
    const s = healthy(2, { grain: 5000, wood: 20 });
    s.cities[0].residents = 99;
    const k = kinds(s);
    expect(k).toContain('idleWorkers');
    expect(k).not.toContain('cityFull');
  });

  it('cityFull is not reported while the city starves (foodRunsOut instead)', () => {
    const s = healthy(6, { grain: 0, wood: 0 });
    s.cities[0].residents = 99;
    const k = kinds(s);
    expect(k).toContain('foodRunsOut');
    expect(k).not.toContain('cityFull');
  });

  it('foodRunsOut: negative net and few turns left', () => {
    const s = healthy(8, { grain: 9, wood: 0 }); // 8 residents eat 2 food per turn: 9 lasts 4 turns
    const w = warnings(s, 0).find((x) => x.kind === 'foodRunsOut');
    expect(w).toEqual({ kind: 'foodRunsOut', turns: 4 });
  });

  it('foodRunsOut: not reported when the stock lasts longer than the threshold', () => {
    const s = healthy(8, { grain: 2 * (economyConfig.warnings.foodTurns + 2), wood: 0 });
    expect(kinds(s)).not.toContain('foodRunsOut');
  });

  it('payRunsOut: soldiers cost drachmas', () => {
    const s = healthy(2, { grain: 50, wood: 0 });
    s.players[0].goods.drachmas = 1;
    addUnit(s, 'spearman', at(1, 1));
    addUnit(s, 'spearman', at(3, 1));
    const w = warnings(s, 0).find((x) => x.kind === 'payRunsOut');
    expect(w).toBeDefined();
  });

  it('idleWorkers: free residents reach the threshold', () => {
    const s = healthy(economyConfig.warnings.idleWorkers + 1);
    const w = warnings(s, 0).find((x) => x.kind === 'idleWorkers');
    expect(w).toEqual({
      kind: 'idleWorkers',
      count: economyConfig.warnings.idleWorkers + 1,
      paused: 0,
    });
  });

  it('idleWorkers: counts paused buildings that could use the workers', () => {
    const s = healthy(economyConfig.warnings.idleWorkers + 1);
    const farm = addBuilding(s, 'farm', at(2, 3));
    s.buildings.find((b) => b.id === farm)!.paused = true;
    const w = warnings(s, 0).find((x) => x.kind === 'idleWorkers');
    expect(w).toMatchObject({ kind: 'idleWorkers', paused: 1 });
  });

  it('notConnected: counts buildings without a road and names the first one', () => {
    const s = healthy();
    s.cities[0].residents = 2;
    addBuilding(s, 'farm', at(0, 0));
    addBuilding(s, 'woodcutter', at(4, 4));
    const w = warnings(s, 0).find((x) => x.kind === 'notConnected');
    expect(w).toMatchObject({ kind: 'notConnected', count: 2, hex: at(0, 0) });
  });

  it('missingInput: a sawmill without wood', () => {
    const s = healthy(4, { grain: 50, wood: 0 });
    // Sawmill next to the city center needs no road (adjacent to the connection point).
    addBuilding(s, 'sawmill', at(2, 1));
    addRoad(s, at(2, 1));
    const w = warnings(s, 0).find((x) => x.kind === 'missingInput');
    expect(w).toEqual({ kind: 'missingInput', count: 1, building: 'sawmill', good: 'wood' });
  });

  it('ignores other players buildings', () => {
    const s = healthy();
    addBuilding(s, 'farm', at(0, 0), 1);
    expect(kinds(s)).not.toContain('notConnected');
  });

  it('settlerWaiting disappears when the settler has an order or has moved', () => {
    const s = healthy();
    const id = addUnit(s, 'settler', at(0, 0));
    const unit = s.units.find((u) => u.id === id)!;
    unit.idleTurns = 99;
    expect(kinds(s)).toContain('settlerWaiting');
    unit.order = { to: at(4, 4), seenEnemies: [] };
    expect(kinds(s)).not.toContain('settlerWaiting');
    unit.order = null;
    unit.hasMoved = true;
    expect(kinds(s)).not.toContain('settlerWaiting');
  });
});

describe('foodRunsOut with several cities sharing one stock', () => {
  /** Two cities (6 residents each = 3 food each); every city center makes 2 grain itself. */
  function twoCities(grain: number) {
    const s = makeTestState(rows, { goods: { grain } });
    addCity(s, at(1, 1), { radius: 1, residents: 6 });
    addCity(s, at(3, 3), { radius: 1, residents: 6 });
    return s;
  }

  it('warns (0 turns) exactly when the newest city would starve this turn', () => {
    // Need 6, production 4: stock 0 and 1 leave the second city hungry, stock 2 feeds both.
    for (const grain of [0, 1, 2, 3]) {
      const s = twoCities(grain);
      const warned = warnings(s, 0).some((w) => w.kind === 'foodRunsOut' && w.turns === 0);
      const reports = endTurn(s).lastReport?.cities ?? [];
      const hungry = reports.some((c) => !c.fed);
      // Hunger reaches only the city that eats last (the newest one).
      if (hungry)
        expect(reports.filter((c) => !c.fed).map((c) => c.cityId)).toEqual([s.cities[1].id]);
      expect(hungry).toBe(grain < 2);
      expect(warned).toBe(hungry);
    }
  });
});
