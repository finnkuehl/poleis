import { describe, expect, it } from 'vitest';
import type { AdvanceCheck } from '../core/rules/advance';
import type { CityStats } from '../core/rules/population';
import { emptyStock } from '../core/rules/goods';
import { economyConfig } from '../data';
import {
  advanceBlockReason,
  advanceRows,
  landGainText,
  growthState,
  growthText,
  needText,
  tradeRows,
} from './cityText';

const stats: CityStats = {
  residents: 6,
  housing: 8,
  foodPerTurn: 3,
  needs: [],
  supply: null,
  growthPerTurn: 1,
  taxPerTurn: 3,
};

describe('growthState', () => {
  it('grows when fed and housing is free', () => {
    const stock = { ...emptyStock(), fish: 3 };
    const s = growthState('settlement', stats, stock);
    expect(s).toEqual({ kind: 'growing', perTurn: 1 });
    expect(growthText(s)).toBe('Growing: +1 per turn');
  });
  it('limits growth to free housing', () => {
    const stock = { ...emptyStock(), grain: 5 };
    expect(growthState('polis', { ...stats, housing: 7 }, stock)).toEqual({
      kind: 'growing',
      perTurn: 1,
    });
    expect(growthState('polis', { ...stats, growthPerTurn: 2 }, stock)).toEqual({
      kind: 'growing',
      perTurn: 2,
    });
  });
  it('is full without free housing', () => {
    const stock = { ...emptyStock(), fish: 3 };
    const s = growthState('settlement', { ...stats, housing: 6 }, stock);
    expect(growthText(s)).toBe('Full – build houses to grow');
  });
  it('is hungry when food in stock does not cover a turn (fish and grain count together)', () => {
    expect(growthText(growthState('settlement', stats, emptyStock()))).toBe(
      'Hungry – loses 1 resident per turn',
    );
    expect(growthState('settlement', stats, { ...emptyStock(), fish: 1, grain: 2 }).kind).toBe(
      'growing',
    );
    expect(growthState('settlement', stats, { ...emptyStock(), fish: 1, grain: 1 }).kind).toBe(
      'hungry',
    );
  });
});

describe('needText', () => {
  it('marks missing needs', () => {
    expect(needText({ good: 'oil', amount: 2, inStock: true })).toBe('Needs 2 Oil per turn');
    expect(needText({ good: 'oil', amount: 2, inStock: false })).toBe(
      'Needs 2 Oil per turn – missing',
    );
  });
});

const check: AdvanceCheck = {
  to: 'polis',
  residents: { have: 12, need: 20, ok: false },
  supply: { good: 'oil', made: 2, needed: 3, ok: false },
  cost: {
    cost: { planks: 20, stone: 20, drachmas: 30 },
    missing: { stone: 5 },
    ok: false,
  },
  canAdvance: false,
};

describe('advanceRows', () => {
  it('shows made / needed per turn', () => {
    const ok = { ...check, supply: { ...check.supply, made: 3, ok: true } };
    expect(advanceRows(ok)[1]).toMatchObject({
      ok: true,
      text: "Oil: makes 3 per turn, needs 3 per turn (your stock doesn't count)",
    });
  });
  it('lists residents, supply and cost', () => {
    const rows = advanceRows(check);
    expect(rows.map((r) => [r.kind, r.ok, r.text])).toEqual([
      ['residents', false, 'Residents 12 / 20'],
      ['supply', false, "Oil: makes 2 per turn, needs 3 per turn (your stock doesn't count)"],
      ['cost', false, 'Cost: 20 Stone, 20 Planks, 30 Drachmas'],
    ]);
    expect(rows[2]?.parts?.map((p) => [p.good, p.missing])).toEqual([
      ['stone', true],
      ['planks', false],
      ['drachmas', false],
    ]);
  });
  it('is empty at the highest level', () => {
    expect(advanceRows({ ...check, to: null })).toEqual([]);
  });
});

describe('advanceBlockReason', () => {
  it('names the first unmet requirement', () => {
    expect(advanceBlockReason(check)).toBe('Not enough residents yet.');
    const r1 = { ...check, residents: { have: 20, need: 20, ok: true } };
    expect(advanceBlockReason(r1)).toBe(
      'Produce more oil first: it makes 2 per turn but 3 are needed.',
    );
    const r2 = { ...r1, supply: { ...r1.supply, ok: true } };
    expect(advanceBlockReason(r2)).toBe('Not enough goods: 5 Stone missing.');
  });
  it('is null when ready or at the top', () => {
    expect(advanceBlockReason({ ...check, canAdvance: true })).toBeNull();
    expect(advanceBlockReason({ ...check, to: null })).toBeNull();
  });
});

describe('tradeRows', () => {
  it('shows only goods you have, never drachmas (food is always listed)', () => {
    const stock = { ...emptyStock(), wood: 5, stone: 1, drachmas: 10 };
    const rows = tradeRows(stock, true, false);
    expect(rows.map((r) => r.good)).toEqual(['wood', 'stone', 'grain', 'fish']);
  });
  it('lists grain and fish even with 0 stock, so a starving player can buy food', () => {
    const rows = tradeRows(emptyStock(), true, false);
    expect(rows.map((r) => r.good)).toEqual(['grain', 'fish']);
    expect(rows[0]).toMatchObject({ amount: 0, canBuy: false });
  });
  it('lists a good with 0 stock while its stock shrinks per turn', () => {
    const nets = { oil: -2, wood: 3 };
    const rows = tradeRows(emptyStock(), true, false, nets);
    expect(rows.map((r) => r.good)).toContain('oil');
    expect(rows.map((r) => r.good)).not.toContain('wood');
  });
  it('shows all goods on request, without drachmas', () => {
    const rows = tradeRows(emptyStock(), true, true);
    expect(rows).toHaveLength(11);
    expect(rows.some((r) => r.good === 'drachmas')).toBe(false);
  });
  it('enables selling with the sell amount and buying with enough drachmas', () => {
    const stock = { ...emptyStock(), wood: 2, grain: 1, drachmas: 3 };
    const wood = tradeRows(stock, true, false).find((r) => r.good === 'wood');
    const grain = tradeRows(stock, true, false).find((r) => r.good === 'grain');
    expect(wood).toMatchObject({ canSell: true, canBuy: true });
    expect(grain).toMatchObject({ canSell: false, canBuy: true });
    const poor = tradeRows({ ...stock, drachmas: 2 }, true, false);
    expect(poor.find((r) => r.good === 'wood')?.canBuy).toBe(false);
  });
  it('disables everything when trading is not enabled', () => {
    const stock = { ...emptyStock(), wood: 5, drachmas: 10 };
    expect(tradeRows(stock, false, false)[0]).toMatchObject({
      canSell: false,
      canBuy: false,
      canSellBulk: false,
      canBuyBulk: false,
    });
  });
  it('enables the bulk buttons only when the whole bulk trade is affordable', () => {
    const { sellAmount, buyPrice, bulkLots } = economyConfig.market;
    const enough = { ...emptyStock(), wood: sellAmount * bulkLots, drachmas: buyPrice * bulkLots };
    expect(tradeRows(enough, true, false)[0]).toMatchObject({
      canSellBulk: true,
      canBuyBulk: true,
    });
    const short = {
      ...emptyStock(),
      wood: sellAmount * bulkLots - 1,
      drachmas: buyPrice * bulkLots - 1,
    };
    expect(tradeRows(short, true, false)[0]).toMatchObject({
      canSell: true,
      canBuy: true,
      canSellBulk: false,
      canBuyBulk: false,
    });
  });
});

describe('landGainText', () => {
  it('says the new radius and the number of free tiles', () => {
    expect(landGainText('polis', 12)).toBe('Polis: land grows to radius 3 (+12 tiles)');
    expect(landGainText('metropolis', 1)).toBe('Metropolis: land grows to radius 4 (+1 tile)');
  });
  it('says so when no free land is left', () => {
    expect(landGainText('polis', 0)).toBe(
      'Polis: land grows to radius 3, but there is no free land around it',
    );
  });
});
