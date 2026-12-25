// Residents, food and taxes (see docs/GAME_DESIGN.md, section 6).
// To rebalance: change the numbers below, save, reload the game.

export const populationConfig = {
  // Residents of a brand-new city (its city center is full right away).
  startResidents: 4,
  // 1 food is eaten per this many residents each turn (rounded up).
  residentsPerFood: 2,
  // Food goods in the order they are eaten (fish first, grain is kept back for settlers and horsemen).
  foodOrder: ['fish', 'grain'] as const,
  // Residents that move in per turn if the city is fed and has free housing. Higher = faster game,
  // but houses fill up sooner too (a house holds 8), so more taps for placing houses.
  growthPerTurn: { settlement: 2, polis: 2, metropolis: 3 },
  // Extra residents per turn when all needs are covered (only on levels that have needs: Polis, Metropolis).
  growthBonusNeedsMet: 1,
  // Residents lost per turn if there is not enough food.
  starvationLoss: 1,
  // A city never drops below this many residents.
  minResidents: 1,
  // 1 drachma of tax per this many residents (rounded down): 20 residents -> 6 per turn (9 with the +50 % needs bonus).
  residentsPerTax: 3,
  // Extra tax (0.5 = +50 %) if all needs of the city's level are covered.
  taxBonus: 0.5,
};
