import { describe, expect, it } from 'vitest';
import {
  fill,
  formatConversion,
  formatError,
  formatGoods,
  formatMissing,
  formatSignedGoods,
  formatStatus,
  formatTerrains,
  formatTurnOf,
  formatRoadTiles,
  formatAdvanceTo,
  formatAdvanced,
  formatBought,
  formatDrachmas,
  formatResidents,
  formatSold,
  formatTurns,
  formatWorkerCount,
  formatMoves,
  formatUnitsReady,
  formatUnitsLost,
  formatCaptured,
  formatAttacked,
  formatNet,
  formatRunsOut,
  formatMade,
  formatCrew,
  formatOnCount,
  formatProblems,
  formatRowFlow,
  formatUsed,
  formatWorkerLine,
  formatPlacement,
  formatNoSpot,
  formatNotConnected,
  placementLine,
} from './format';
import { BUILDING_IDS, BUILDINGS } from '../data';
import type { GoodFlow } from '../core/rules/economy';

describe('i18n/format', () => {
  it('formats goods in display order and skips zeros', () => {
    expect(formatGoods({ stone: 1, wood: 2, ore: 0 })).toBe('2 Wood, 1 Stone');
    expect(formatGoods({})).toBe('');
  });
  it('formats terrains', () => {
    expect(formatTerrains(['forest'])).toBe('forest');
    expect(formatTerrains(['plains', 'hills'])).toBe('plains or hills');
  });
  it('formats errors', () => {
    expect(formatError({ code: 'notAffordable', missing: { wood: 2, stone: 1 } })).toBe(
      'Not enough goods: 2 Wood, 1 Stone missing.',
    );
    expect(formatError({ code: 'needsNeighbor', terrains: ['forest'] })).toBe(
      'Must be built next to forest.',
    );
    expect(formatError({ code: 'cannotDemolishCityCenter' })).toBe(
      'The city center cannot be demolished.',
    );
  });
  it('formats statuses', () => {
    expect(formatStatus({ kind: 'producing' })).toBe('Producing');
    expect(formatStatus({ kind: 'missingWorkers', assigned: 1, needed: 2 })).toBe(
      'Missing workers (1/2)',
    );
    expect(formatStatus({ kind: 'missingInput', missing: { wood: 2 } })).toBe(
      'Missing input: 2 Wood',
    );
  });
  it('formats signed goods, conversions and missing goods', () => {
    expect(formatSignedGoods({ stone: 1, wood: 2 })).toBe('+2 Wood, +1 Stone');
    expect(formatConversion({ wood: 2 }, { planks: 2 })).toBe('2 Wood → 2 Planks');
    expect(formatMissing({ wood: 2 })).toBe('Missing: 2 Wood');
  });
  it('formats worker counts and turns', () => {
    expect(formatWorkerCount(1)).toBe('1 worker');
    expect(formatWorkerCount(2)).toBe('2 workers');
    expect(formatTurnOf(3, 120)).toBe('Turn 3 / 120');
  });
  it('formats road tile counts with singular and plural', () => {
    expect(formatRoadTiles(1)).toBe('1 new road tile');
    expect(formatRoadTiles(2)).toBe('2 new road tiles');
  });
  it('formats plural forms', () => {
    expect(formatResidents(1)).toBe('1 resident');
    expect(formatResidents(0)).toBe('0 residents');
    expect(formatResidents(6)).toBe('6 residents');
    expect(formatDrachmas(1)).toBe('1 drachma');
    expect(formatDrachmas(3)).toBe('3 drachmas');
    expect(formatTurns(1)).toBe('1 turn');
    expect(formatTurns(3)).toBe('3 turns');
  });
  it('formats the advance, trade and level texts', () => {
    expect(formatAdvanceTo('polis')).toBe('Advance to Polis');
    expect(formatAdvanced('Argos', 'polis')).toBe('Argos is now a Polis.');
    expect(formatSold('wood', 2, 1)).toBe('Sold 2 Wood for 1 drachma.');
    expect(formatBought('wood', 1, 3)).toBe('Bought 1 Wood for 3 drachmas.');
  });
  it('formats unit texts', () => {
    expect(formatMoves(2)).toBe('2');
    expect(formatMoves(0.5)).toBe('0.5');
    expect(formatUnitsReady(1)).toBe('1 unit has arrived – can act next turn');
    expect(formatUnitsReady(3)).toBe('3 units have arrived – can act next turn');
    expect(formatUnitsLost(1)).toBe('1 unit was lost (hunger or missing pay)');
    expect(formatUnitsLost(2)).toBe('2 units were lost (hunger or missing pay)');
    expect(formatCaptured(['Argos'])).toBe('You captured Argos!');
    expect(formatCaptured(['Argos', 'Delphi'])).toBe('You captured 2 cities!');
    const base = { damage: 5, counter: 0, defenderDies: false, attackerDies: false };
    expect(formatAttacked('Spearman', base)).toBe('Spearman attacked: 5 damage.');
    expect(formatAttacked('Spearman', { ...base, damage: 10, defenderDies: true })).toBe(
      'Spearman defeated the enemy.',
    );
    expect(formatAttacked('Spearman', { ...base, counter: 3 })).toBe(
      'Spearman attacked: 5 damage, took 3.',
    );
    expect(formatAttacked('Scout', { ...base, damage: 1, counter: 4, attackerDies: true })).toBe(
      'Scout attacked: 1 damage. Your scout was lost.',
    );
  });
  it('fills placeholders', () => {
    expect(fill('Build {building} here?', { building: 'House' })).toBe('Build House here?');
  });
  it('formats economy flows', () => {
    expect(formatNet(4)).toBe('+4');
    expect(formatNet(-2)).toBe('−2');
    expect(formatNet(0)).toBe('0');
    expect(formatRunsOut(0)).toBe('Runs out this turn');
    expect(formatRunsOut(1)).toBe('Runs out in 1 turn');
    expect(formatRunsOut(3)).toBe('Runs out in 3 turns');
    const flow: GoodFlow = {
      good: 'wood',
      stock: 5,
      produced: [{ source: 'woodcutter', amount: 4, count: 2 }],
      consumed: [
        { source: 'building', detail: 'sawmill', amount: 2, count: 1 },
        { source: 'residents', amount: 3, count: 1 },
        { source: 'units', amount: 1, count: 1 },
      ],
      net: -2,
      turnsLeft: 2,
    };
    expect(formatMade(flow)).toBe('Made: Woodcutter ×2 +4');
    expect(formatUsed(flow)).toBe('Used: Sawmill −2, residents −3, units −1');
    expect(formatMade({ ...flow, produced: [] })).toBeNull();
    expect(formatWorkerLine({ residents: 8, housing: 12, working: 6, free: 2, missing: 1 })).toBe(
      'Residents 8 / 12 · Working 6 · Free 2 · Missing 1',
    );
  });

  it('describes where every buildable building fits, never empty', () => {
    for (const id of BUILDING_IDS) {
      if (!BUILDINGS[id].playerCanBuild) continue;
      const line = placementLine(id);
      expect(line.length, id).toBeGreaterThan(0);
      expect(line.charAt(0), id).toBe(line.charAt(0).toUpperCase());
      expect(line, id).not.toMatch(/[{}]/);
    }
  });
  it('formats placement options', () => {
    expect(formatPlacement([{ on: ['plains', 'hills'] }])).toBe('Plains or hills');
    expect(formatPlacement([{ on: ['mountains'] }])).toBe('Mountains');
    expect(formatPlacement([{ on: ['plains', 'hills'], nextTo: ['coast'] }])).toBe(
      'Plains or hills at the coast',
    );
    expect(
      formatPlacement([{ on: ['forest'] }, { on: ['plains', 'hills'], nextTo: ['forest'] }]),
    ).toBe('Forest, or plains/hills next to forest');
    expect(
      formatPlacement([
        { on: ['hills', 'mountains'] },
        { on: ['plains'], nextTo: ['hills', 'mountains'] },
      ]),
    ).toBe('Hills or mountains, or plains next to them');
  });
  it('formats why a building has no spot', () => {
    expect(
      formatNoSpot('mine', {
        ok: false,
        reason: 'noTerrain',
        terrains: ['mountains'],
        towerCanHelp: true,
      }),
    ).toBe('No mountains in your land \u2013 a watchtower can claim more land');
    expect(
      formatNoSpot('farm', {
        ok: false,
        reason: 'noFreeSpot',
        terrains: ['plains'],
        towerCanHelp: false,
      }),
    ).toBe('No free spot in your land');
    expect(formatNoSpot('farm', { ok: true })).toBe('');
    const locked = {
      ok: false as const,
      reason: 'levelLocked' as const,
      level: 'polis' as const,
      terrains: ['plains' as const],
      towerCanHelp: false,
    };
    expect(formatNoSpot('temple', locked)).toBe(
      'Free spots only in cities below Polis \u2013 a Temple needs Polis land',
    );
    expect(formatNoSpot('temple', { ...locked, towerCanHelp: true })).toBe(
      'Free spots only in cities below Polis \u2013 a Temple needs Polis land \u2013 or claim more land with a watchtower in a Polis',
    );
    const limit = {
      ok: false as const,
      reason: 'limit' as const,
      terrains: [] as never[],
      towerCanHelp: false,
    };
    expect(formatNoSpot('borderTower', { ...limit, limit: 'tower' })).toBe('');
    expect(formatNoSpot('wonder', { ...limit, limit: 'wonder' })).toBe(
      'Only one world wonder per civilization',
    );
  });
  it('formats the missing road link', () => {
    expect(formatNotConnected(1)).toBe('Not connected \u2013 needs 1 road tile');
    expect(formatNotConnected(3)).toBe('Not connected \u2013 needs 3 road tiles');
  });
});

describe('building row formatters', () => {
  it('formats counts, crews and flows', () => {
    expect(formatOnCount(2, 3)).toBe('2 of 3 on');
    expect(formatCrew(4, 6)).toBe('4/6 workers');
    expect(formatRowFlow({ produced: { grain: 8 }, consumed: {} })).toBe('+8 grain');
    expect(formatRowFlow({ produced: { planks: 2 }, consumed: { wood: 2 } })).toBe(
      '2 wood \u2192 2 planks',
    );
    expect(formatRowFlow({ produced: {}, consumed: {} })).toBe('');
  });
  it('lists problems or returns null', () => {
    expect(formatProblems({ notConnected: 0, missingWorkers: 0, missingInput: 0 })).toBeNull();
    expect(formatProblems({ notConnected: 1, missingWorkers: 2, missingInput: 0 })).toBe(
      '1 not connected, 2 without workers',
    );
  });
});
