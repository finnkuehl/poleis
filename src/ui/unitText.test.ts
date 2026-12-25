import { describe, expect, it } from 'vitest';
import type { CombatPreview } from '../core/rules/combat';
import { emptyStock } from '../core/rules/goods';
import type { Unit } from '../core/state';
import {
  attackLegend,
  attackLabel,
  aboardState,
  aboardText,
  cargoText,
  inUnitCycle,
  onTheWayText,
  orderOutcomeText,
  trainBusyText,
  trainOptions,
  unitStatLine,
  ownUnitStatLine,
  unitStatus,
  unitStatusText,
  upkeepText,
} from './unitText';

function unit(over: Partial<Unit>): Unit {
  return {
    id: 1,
    type: 'spearman',
    owner: 0,
    hex: { q: 0, r: 0 },
    hp: 10,
    movesLeft: 1,
    hasMoved: false,
    acted: false,
    attacked: false,
    capturing: null,
    order: null,
    aboard: null,
    ...over,
  };
}
const preview = (over: Partial<CombatPreview>): CombatPreview => ({
  damage: 5,
  counter: 5,
  defenderDies: false,
  attackerDies: false,
  ...over,
});

describe('ownUnitStatLine', () => {
  it('shows the moves left of the movement, halves included', () => {
    expect(ownUnitStatLine('spearman', 2)).toBe('Attack 2 · Defense 2 · Range 1 · Moves 2 / 2');
    expect(ownUnitStatLine('settler', 0.5)).toBe('Attack 0 · Defense 1 · Range – · Moves 0.5 / 1');
  });
});

describe('unitStatLine', () => {
  it('lists attack, defense, range and moves', () => {
    expect(unitStatLine('spearman')).toBe('Attack 2 · Defense 2 · Range 1 · Moves 2');
    expect(unitStatLine('settler')).toBe('Attack 0 · Defense 1 · Range – · Moves 1');
  });
});

describe('unitStatus', () => {
  it('is ready with moves left', () => expect(unitStatus(unit({}), false)).toBe('ready'));
  it('can still attack without moves when a target is in reach', () =>
    expect(unitStatus(unit({ movesLeft: 0, acted: true }), true)).toBe('canAttack'));
  it('is done without moves and without targets', () =>
    expect(unitStatus(unit({ movesLeft: 0, acted: true }), false)).toBe('done'));
  it('is done after an attack', () =>
    expect(unitStatus(unit({ attacked: true, acted: true, movesLeft: 1 }), true)).toBe('done'));
  it('is fresh right after training', () => {
    const fresh = unit({ movesLeft: 0, hasMoved: true, attacked: true });
    expect(unitStatus(fresh, true)).toBe('fresh');
    expect(unitStatusText('fresh')).toBe('Just trained – can act next turn');
  });
  it('is done without moves when it cannot attack', () =>
    expect(unitStatus(unit({ type: 'settler', movesLeft: 0 }), true)).toBe('done'));
});

describe('attackLabel', () => {
  it('shows the damage', () => {
    expect(attackLabel(preview({ counter: 0 }))).toBe('\u22125');
  });
  it('adds the counterattack', () => {
    expect(attackLabel(preview({ damage: 3, counter: 2 }))).toBe('\u22123 \u21A92');
  });
  it('shows a skull when the enemy dies', () => {
    expect(attackLabel(preview({ damage: 12, defenderDies: true, counter: 0 }))).toBe(
      '\u221212 \u2620',
    );
  });
  it('warns when the counterattack would kill the attacker', () => {
    expect(attackLabel(preview({ damage: 3, counter: 12, attackerDies: true }))).toBe(
      '\u22123 \u21A912 \u2716',
    );
  });
});

describe('trainOptions', () => {
  const rich = { ...emptyStock(), planks: 10, bronze: 10, grain: 10, drachmas: 10 };
  const byId = (o: ReturnType<typeof trainOptions>, id: string) => o.find((x) => x.id === id);

  it('offers units by city level', () => {
    const o = trainOptions({ cityLevel: 'settlement', residents: 6, stock: rich });
    expect(byId(o, 'spearman')?.state).toBe('ok');
    expect(byId(o, 'hoplite')).toMatchObject({ state: 'locked', level: 'polis' });
    expect(byId(o, 'horseman')).toMatchObject({ state: 'locked', level: 'metropolis' });
  });
  it('lists missing goods', () => {
    const o = trainOptions({
      cityLevel: 'settlement',
      residents: 6,
      stock: { ...emptyStock(), planks: 5 },
    });
    expect(byId(o, 'spearman')).toMatchObject({ state: 'unaffordable', missing: { bronze: 1 } });
  });
  it('blocks settlers in small cities', () => {
    const small = { cityLevel: 'settlement', residents: 2, stock: rich, building: 'cityCenter' };
    const o = trainOptions(small as Parameters<typeof trainOptions>[0]);
    expect(byId(o, 'settler')).toMatchObject({ state: 'noResidents', residentsNeeded: 3 });
    expect(
      byId(
        trainOptions({ ...small, residents: 3 } as Parameters<typeof trainOptions>[0]),
        'settler',
      )?.state,
    ).toBe('ok');
    // The barracks list has no settler any more.
    expect(
      byId(trainOptions({ cityLevel: 'settlement', residents: 6, stock: rich }), 'settler'),
    ).toBeUndefined();
  });
  it('sorts ready units first', () => {
    const o = trainOptions({ cityLevel: 'settlement', residents: 6, stock: rich });
    expect(o[0]?.state).toBe('ok');
    expect(o[o.length - 1]?.state).toBe('locked');
  });
});

describe('onTheWayText', () => {
  it('shows the arrival estimate with plurals', () => {
    expect(onTheWayText(3)).toBe('On the way – arrives in 3 turns');
    expect(onTheWayText(1)).toBe('On the way – arrives in 1 turn');
  });
  it('falls back without an estimate', () => expect(onTheWayText(null)).toBe('On the way'));
});

describe('orderOutcomeText', () => {
  it('reports arrival as info', () =>
    expect(orderOutcomeText('arrived', 'scout')).toEqual({ text: 'Scout arrived', kind: 'info' }));
  it('reports stops as errors', () => {
    expect(orderOutcomeText('enemySpotted', 'scout')).toEqual({
      text: 'Scout stopped: enemy in sight',
      kind: 'error',
    });
    expect(orderOutcomeText('blocked', 'spearman')).toEqual({
      text: 'Spearman stopped: the way is blocked',
      kind: 'error',
    });
  });
});

describe('ship texts', () => {
  it('cargo text shows the count and the capacity', () => {
    expect(cargoText(1, 2)).toBe('Aboard: 1 / 2');
  });

  it('the harbor trains only ships; locked ships name their level', () => {
    const options = trainOptions({
      cityLevel: 'polis',
      residents: 10,
      stock: { ...emptyStock(), planks: 20, bronze: 5 },
      building: 'harbor',
    });
    expect(options.map((o) => [o.id, o.state])).toEqual([
      ['transport', 'ok'],
      ['trireme', 'locked'],
    ]);
    expect(options[1].level).toBe('metropolis');
    expect(
      trainOptions({ cityLevel: 'polis', residents: 10, stock: emptyStock() }).map((o) => o.id),
    ).not.toContain('transport');
  });

  it('the Units button cycles ships, but passengers only while they can land', () => {
    const base = { aboard: null, movesLeft: 3, attacked: false } as unknown as Unit;
    const passenger = { ...base, aboard: 7 } as Unit;
    expect(inUnitCycle(base, true, 0)).toBe(true);
    expect(inUnitCycle(base, false, 0)).toBe(false);
    expect(inUnitCycle(passenger, true, 2)).toBe(true);
    expect(inUnitCycle(passenger, true, 0)).toBe(false);
    expect(inUnitCycle({ ...passenger, movesLeft: 0 } as Unit, true, 2)).toBe(false);
  });
});

describe('passenger state', () => {
  const p = { movesLeft: 1, attacked: false } as unknown as Unit;
  it('lands, waits for the next turn, or has no shore', () => {
    expect(aboardState(p, 2)).toBe('land');
    expect(aboardState(p, 0)).toBe('noTile');
    expect(aboardState({ ...p, movesLeft: 0 } as Unit, 2)).toBe('noMoves');
    expect(aboardText('noMoves')).toMatch(/next turn/);
  });
});

describe('training texts', () => {
  it('shows the upkeep once, per unit and turn', () => {
    expect(upkeepText()).toBe('Upkeep: 1 food + 1 drachma per unit per turn');
  });

  it('names the busy building', () => {
    expect(trainBusyText('barracks')).toBe('Barracks busy – one order per turn');
    expect(trainBusyText('cityCenter')).toBe('City center busy – one order per turn');
  });

  it('says "about" for a guessed route', () => {
    expect(onTheWayText(3, true)).toBe('On the way – about 3 turns');
    expect(onTheWayText(3)).toBe('On the way – arrives in 3 turns');
  });
});

describe('attackLegend', () => {
  const p = (damage: number, counter = 0, defenderDies = false, attackerDies = false) => ({
    damage,
    counter,
    defenderDies,
    attackerDies,
  });
  it('is null without labels', () => {
    expect(attackLegend([])).toBeNull();
  });
  it('names only the symbols that appear', () => {
    expect(attackLegend([p(4)])).toBe('\u22124 damage');
    expect(attackLegend([p(4, 3)])).toBe('\u22124 damage \u00B7 \u21A93 counterattack');
    expect(attackLegend([p(4, 3, false, true), p(5, 0, true)])).toBe(
      '\u22124 damage \u00B7 \u21A93 counterattack \u00B7 \u2716 your unit dies \u00B7 \u2620 enemy dies',
    );
  });
});
