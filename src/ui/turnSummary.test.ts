import { describe, expect, it } from 'vitest';
import type { CityReport } from '../core/rules/population';
import type { TurnReport } from '../core/rules/production';
import { summaryLine, turnSummary, type SummaryContext } from './turnSummary';

function cityReport(over: Partial<CityReport>): CityReport {
  return {
    cityId: 1,
    residentsBefore: 6,
    residentsAfter: 6,
    foodNeeded: 3,
    foodEaten: {},
    fed: true,
    needsMet: true,
    needsConsumed: {},
    taxes: 0,
    ...over,
  };
}

function report(...cities: CityReport[]): TurnReport {
  return {
    turn: 5,
    player: 0,
    delta: {},
    buildings: [],
    cities,
    units: {
      spawned: 0,
      upkeepEaten: {},
      upkeepPaid: 0,
      hungry: false,
      unpaid: false,
      starving: false,
      lost: 0,
    },
    captured: [],
    orders: [],
  };
}

function lines(r: TurnReport | null, ctx: SummaryContext = {}) {
  return turnSummary(r, ctx).map(({ text, kind }) => ({ text, kind }));
}

const texts = (r: TurnReport | null, ctx: SummaryContext = {}) => lines(r, ctx).map((l) => l.text);

describe('turnSummary', () => {
  it('shows nothing in a quiet turn, even with growth and taxes', () => {
    expect(lines(report(cityReport({})))).toEqual([]);
    expect(lines(report(cityReport({ residentsAfter: 8, taxes: 42 })))).toEqual([]);
    expect(lines(null)).toEqual([]);
  });
  it('reports hunger as bad news', () => {
    const r = report(cityReport({ fed: false, residentsAfter: 5, taxes: 2 }));
    expect(lines(r)).toEqual([{ text: 'Hunger in City: lost 1 resident', kind: 'error' }]);
  });
  it('reports hunger without a loss at the minimum', () => {
    const r = report(cityReport({ fed: false, residentsBefore: 1, residentsAfter: 1 }));
    expect(texts(r)).toEqual(['Hunger in City: too little food.']);
  });
  it('joins hunger and "ready to advance" of several cities', () => {
    const cityNames = { 1: 'Argos', 2: 'Megara', 3: 'Delphi' };
    const hungry = report(
      cityReport({ fed: false, residentsAfter: 5 }),
      cityReport({ cityId: 2, fed: false, residentsAfter: 4 }),
    );
    expect(texts(hungry, { cityNames })).toEqual(['Hunger in Argos and Megara: lost 3 residents']);
    const ready = report(cityReport({}), cityReport({ cityId: 2 }), cityReport({ cityId: 3 }));
    expect(texts(ready, { cityNames, canAdvance: { 1: 'polis' } })).toEqual([
      'Argos is ready to advance to Polis',
    ]);
    expect(
      texts(ready, { cityNames, canAdvance: { 1: 'polis', 2: 'polis', 3: 'metropolis' } }),
    ).toEqual(['Argos, Megara and Delphi are ready to advance']);
  });
  it('reports one new unit by name, several in one line with plurals', () => {
    const r = report();
    r.units.spawned = 3;
    expect(texts(r, { spawnedUnits: ['settler'] })).toEqual([
      'Settler has arrived – can act next turn',
    ]);
    expect(texts(r, { spawnedUnits: ['spearman', 'archer', 'spearman'] })).toEqual([
      'New: 2 spearmen, 1 archer – can act next turn',
    ]);
    expect(texts(r)).toEqual(['3 units have arrived – can act next turn']);
    r.units.spawned = 1;
    expect(texts(r)).toEqual(['1 unit has arrived – can act next turn']);
  });
  it('reports hungry and lost units as errors', () => {
    const r = {
      ...report(),
      units: {
        spawned: 0,
        upkeepEaten: {},
        upkeepPaid: 0,
        hungry: true,
        unpaid: false,
        starving: true,
        lost: 1,
      },
    };
    expect(lines(r)).toEqual([
      { text: '1 unit was lost (hunger or missing pay)', kind: 'error' },
      { text: 'Your units are hungry: each lost 2 HP', kind: 'error' },
    ]);
  });
  it('says soldiers were not paid, or hungry and not paid', () => {
    const units = {
      spawned: 0,
      upkeepEaten: {},
      upkeepPaid: 0,
      hungry: false,
      unpaid: true,
      starving: true,
      lost: 0,
    };
    expect(lines({ ...report(), units })).toEqual([
      { text: 'Your soldiers were not paid: each lost 2 HP', kind: 'error' },
    ]);
    expect(lines({ ...report(), units: { ...units, hungry: true } })).toEqual([
      { text: 'Your soldiers were hungry and not paid: each lost 2 HP', kind: 'error' },
    ]);
  });
  it('reports move orders after the unit lines and before captured cities', () => {
    const r = {
      ...report(),
      units: {
        spawned: 1,
        upkeepEaten: {},
        upkeepPaid: 0,
        hungry: false,
        unpaid: false,
        starving: false,
        lost: 0,
      },
      captured: [3],
      orders: [
        { unitId: 1, unitType: 'scout' as const, outcome: 'arrived' as const },
        { unitId: 2, unitType: 'spearman' as const, outcome: 'enemySpotted' as const },
        { unitId: 3, unitType: 'settler' as const, outcome: 'blocked' as const },
      ],
    };
    expect(lines(r)).toEqual([
      { text: 'Spearman stopped: enemy in sight', kind: 'error' },
      { text: 'Settler stopped: the way is blocked', kind: 'error' },
      { text: '1 unit has arrived – can act next turn', kind: 'info' },
      { text: 'Scout arrived', kind: 'info' },
      { text: 'You captured City!', kind: 'info' },
    ]);
  });
  it('joins equal move orders, one line per result', () => {
    const order = (unitId: number, outcome: 'arrived' | 'enemySpotted') => ({
      unitId,
      unitType: 'scout' as const,
      outcome,
    });
    const r: TurnReport = {
      ...report(),
      orders: [
        order(1, 'arrived'),
        order(2, 'enemySpotted'),
        order(3, 'arrived'),
        order(4, 'enemySpotted'),
        order(5, 'enemySpotted'),
      ],
    };
    expect(texts(r)).toEqual(['3 units stopped: enemy in sight', '2 units arrived']);
  });
  it('replaces "arrived" with a capture line for a unit that is now capturing', () => {
    const r: TurnReport = {
      ...report(),
      orders: [
        { unitId: 4, unitType: 'hoplite', outcome: 'arrived' },
        { unitId: 5, unitType: 'archer', outcome: 'arrived' },
      ],
    };
    const capturing = [{ unitId: 4, unitType: 'hoplite' as const, city: 'Argos' }];
    expect(lines(r, { capturing })).toEqual([
      { text: 'Archer arrived', kind: 'info' },
      { text: 'Hoplite is capturing Argos – keep it alive until your next turn', kind: 'info' },
    ]);
  });
  it('reports captured cities', () => {
    expect(lines({ ...report(), captured: [3] }, { cityNames: { 3: 'Argos' } })).toEqual([
      { text: 'You captured Argos!', kind: 'info' },
    ]);
    expect(lines({ ...report(), captured: [3, 4] })).toEqual([
      { text: 'You captured 2 cities!', kind: 'info' },
    ]);
  });
  it('puts bad news first, then own good news, then rivals', () => {
    const r: TurnReport = {
      ...report(cityReport({ fed: false, residentsAfter: 5 })),
      captured: [1],
      orders: [{ unitId: 1, unitType: 'scout', outcome: 'blocked' }],
    };
    r.units.lost = 1;
    r.units.starving = true;
    r.units.unpaid = true;
    const news = [
      summaryLine('rival', 'rival news'),
      summaryLine('attack', 'attacked'),
      summaryLine('threat', 'city lost'),
    ];
    expect(texts(r, { news })).toEqual([
      'city lost',
      '1 unit was lost (hunger or missing pay)',
      'attacked',
      'Hunger in City: lost 1 resident',
      'Your soldiers were not paid: each lost 2 HP',
      // Exactly six bad lines: all stay, the count comes on top.
      'Scout stopped: the way is blocked',
      '+ 2 more',
    ]);
  });
  it('keeps at most six lines and counts the rest', () => {
    const news = (bad: number, rival: number) => [
      ...Array.from({ length: rival }, (_, i) => summaryLine('rival', `rival ${i}`)),
      ...Array.from({ length: bad }, (_, i) => summaryLine('attack', `bad ${i}`)),
    ];
    expect(texts(null, { news: news(2, 4) })).toHaveLength(6);
    const capped = texts(null, { news: news(2, 7) });
    expect(capped).toHaveLength(6);
    expect(capped.slice(0, 2)).toEqual(['bad 0', 'bad 1']);
    expect(capped[5]).toBe('+ 4 more');
    // Six bad lines are all kept; the count comes on top.
    const full = texts(null, { news: news(6, 2) });
    expect(full).toHaveLength(7);
    expect(full[5]).toBe('bad 5');
    expect(full[6]).toBe('+ 2 more');
    // Only with more bad lines than fit, bad news is cut.
    expect(texts(null, { news: news(8, 1) }).slice(4)).toEqual(['bad 4', '+ 4 more']);
  });
});

describe('armies and guards', () => {
  it('shows one line per army that stopped together, a lone unit by name', () => {
    const r = report();
    r.orders = [
      { unitId: 1, unitType: 'spearman', outcome: 'enemySpotted', units: 5 },
      { unitId: 7, unitType: 'archer', outcome: 'underFire', units: 3 },
      { unitId: 9, unitType: 'hoplite', outcome: 'blocked', units: 1 },
    ];
    expect(texts(r)).toEqual([
      'Army of 5 stopped: enemy in sight',
      'Army of 3 stopped: under enemy fire',
      'Hoplite stopped: the way is blocked',
    ]);
  });
  it('reports woken guards as bad news', () => {
    const r = report();
    const guard = { unitId: 1, unitType: 'spearman' as const, hex: { q: 0, r: 0 } };
    r.woken = [guard];
    expect(lines(r)).toEqual([{ text: 'Spearman on guard: enemy in sight', kind: 'error' }]);
    r.woken = [guard, { ...guard, unitId: 2 }];
    expect(texts(r)).toEqual(['2 guards see an enemy']);
  });
});

describe('army arrival', () => {
  it('is one line and stays next to the capture line', () => {
    const r = report();
    r.orders = [{ unitId: 1, unitType: 'spearman', outcome: 'arrived', army: true }];
    const texts = turnSummary(r, {
      capturing: [{ unitId: 1, unitType: 'spearman', city: 'Argos' }],
    }).map((l) => l.text);
    expect(texts).toContain('Your army has arrived');
    expect(texts).toHaveLength(2);
  });
});

describe('an army that sees more enemies', () => {
  it('gets one line, as a warning', () => {
    const entry = { unitId: 1, unitType: 'spearman', outcome: 'moreEnemies' } as const;
    const r = report();
    r.orders = [{ ...entry, enemies: 1 }];
    expect(lines(r)).toEqual([{ text: 'Your army discovered 1 more enemy', kind: 'error' }]);
    r.orders = [{ ...entry, enemies: 3 }];
    expect(lines(r)).toEqual([{ text: 'Your army discovered 3 more enemies', kind: 'error' }]);
  });
});
