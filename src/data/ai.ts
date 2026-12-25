// AI civilizations (docs/GAME_DESIGN.md, section 9).
// The AI is "utility-based": every possible action gets a score ("utility"); each step it does the
// highest-scoring one it can afford. All scores and thresholds live here, so you can tune them:
// a higher number = the AI wants it more / earlier. Scores are compared with each other, so
// only the relation matters (100 beats 60).

import type { BuildingId } from './buildings';
import type { CivId } from './game';
import type { Goods } from './goods';
import type { UnitId } from './units';

export type Personality = 'merchant' | 'warrior' | 'builder';

// The personality of each AI civilization.
export const AI_CIVS: Record<CivId, { personality: Personality }> = {
  athens: { personality: 'merchant' },
  sparta: { personality: 'warrior' },
  corinth: { personality: 'builder' },
};

/** Wishes the personality can make stronger or weaker (multiplier on the base utility). */
export type PersonalityWish =
  'house' | 'marketplace' | 'trade' | 'temple' | 'wonder' | 'barracks' | 'expand';

export const aiConfig = {
  // No AI civilization attacks anyone before this turn (peace time).
  peaceUntilTurn: 15,
  // An AI civilization places its world wonder only from this turn on (like the peace time, this
  // is AI-only: the human may build it whenever they can).
  wonderFromTurn: 76,
  // From this many turns before `wonderFromTurn` on, an AI with a Metropolis does not sell the
  // goods the wonder costs (it is expensive and has to be collected first).
  wonderSaveLead: 20,

  // Personality of an AI that plays the human's civilization (no civ). Test mode only (`&watch`).
  watchPersonality: 'builder' as Personality,
  // Watch mode (`&watch`): milliseconds between two automatic turns.
  watchIntervalMs: 1000,

  // Seafaring AI comes later: until then the AI civilizations never build these buildings and
  // never train these units (they stay on the mainland).
  neverBuild: ['harbor'] as readonly BuildingId[],
  neverTrain: ['transport', 'trireme'] as readonly UnitId[],

  // --- Turn driver ---
  // The most actions one AI civilization takes per turn (keeps a turn fast).
  maxActionsPerTurn: 60,
  // The AI stops for the turn when the best remaining action scores this or less.
  minUtility: 10,

  // --- Base utilities (before urgency and personality) ---
  utility: {
    // Connecting a freshly built building to the road network (an unconnected building is useless).
    connectRoad: 900,
    // Advancing a city that meets all requirements.
    advance: 800,
    // Keeping the goods for an advance whose other requirements are met.
    advanceReserve: 700,
    // Food buildings (fishery, farm); multiplied by how short food is.
    food: 100,
    // A house when the city runs out of housing.
    house: 75,
    // Income buildings, multiplied by how far the income is below its target.
    woodcutter: 80,
    quarry: 70,
    sawmill: 85,
    // Chains that prepare the next city level.
    oilChain: 60,
    wineChain: 60,
    // (Raised with the faster growth: units and the Metropolis need bronze much earlier.)
    bronzeChain: 82,
    // Optional buildings.
    marketplace: 40,
    temple: 45,
    barracks: 80,
    // The barracks of a cramped civilization (see `crampedFreePlains`), before the turn it
    // would normally be built.
    barracksCramped: 160,
    // The wonder before its goods are ready (multiplied by the personality weight, so only
    // 150 for weight 0.6).
    wonder: 250,
    // The wonder once it is due (goods ready): replaces `wonder` and ignores the personality
    // weight. Above every other building wish (the highest are about 340), so the wonder gets
    // any tile that frees up.
    wonderDue: 400,
    // Tearing down one house of a Metropolis to make room for the wonder (all goods are ready, but
    // the land is full). Above `wonderDue`, so it happens first.
    wonderMakeRoom: 410,
    // Border towers: to reach terrain a wished building needs / when plains run out / to grow.
    towerForTerrain: 0.9, // x the utility of the wish that is stuck
    towerForPlains: 110,
    towerToExpand: 20,
    // A city (with tower room left) is nearly full: its watchtower must come before the last
    // plains tiles are built over (a tower needs a free plains/hills tile).
    towerCityFull: 130,
    // Trading: selling a big surplus, buying the few goods that block an important wish.
    sell: 35,
    buy: 65,
  },

  // --- Tuning of the economy wishes ---
  // Free housing of a city counted as future workers (a growing city staffs buildings soon).
  futureWorkerHousing: 3,
  // Food urgency = 1 + min(foodUrgencyMax, food deficit / foodUrgencyDivisor).
  foodUrgencyMax: 2,
  foodUrgencyDivisor: 2,
  // A food stock this big halves the food urgency.
  foodStockHalvesUrgency: 20,
  // Farm wish strength relative to the base food utility.
  farmFactor: 0.9,
  // Housing buffer a Metropolis keeps (room for the wonder's crew).
  metropolisHouseBuffer: 4,
  // A city with at most this much free housing and no spare workers builds houses for workers.
  needsWorkersMaxFreeHousing: 3,
  // A Settlement with less housing than this builds houses a bit earlier (prepares the Polis).
  preparePolisHousing: 22,
  preparePolisFactor: 1.2,
  // House wish factor when the city lacks workers.
  workerShortHouseFactor: 1.3,
  // Second building of a chain (press, winery, smelter) is wished a bit more than the first.
  chainSecondFactor: 1.1,
  // Most mines the bronze chain builds.
  maxMines: 2,
  // The shortage of goods is read from this many of the strongest unaffordable wishes.
  shortageTopWishes: 4,
  // Extra stone income wanted per city level.
  stoneIncomePerLevel: 2,
  // Income building wish: at most 1 + this x (how far the income is below the target).
  incomeDeficitCap: 3,
  // A sawmill is also built when this much wood is in stock.
  sawmillWoodStock: 30,

  // --- Targets ---
  // Food net per turn the AI wants to keep (after the residents ate), looking a few turns ahead.
  foodNetTarget: 1,
  // Food in stock from which the AI no longer worries about a food shortage when counting workers.
  foodStockSafe: 6,
  // Turns of growth the AI plans food for.
  foodLookAheadTurns: 3,
  // Do not build more of an income building when this much of the good is in stock.
  stockSatiation: { wood: 60, stone: 60, planks: 50 },
  // Net income per turn wanted for the basic goods (+ extra when a wish is short of the good).
  incomeTarget: { wood: 2, stone: 2, planks: 2 },
  incomeShortageBonus: 2,
  // A sawmill is only built once the wood income (net) can feed it (it eats this much per turn).
  sawmillWoodNeeded: 2,
  // Goods that cheaper wishes must leave in the stock (income buildings may use them): the AI
  // never spends its last wood on houses and the like, so it can always build a woodcutter.
  keepStock: { wood: 4 } as Goods,
  // Most buildings of a kind the AI keeps per city (stops endless building).
  maxPerCity: {
    woodcutter: 4,
    quarry: 3,
    sawmill: 2,
    fishery: 4,
    farm: 8,
    oliveGrove: 4,
    vineyard: 4,
  },
  // House: build when free housing is at most this (builders plan ahead).
  houseBuffer: { merchant: 1, warrior: 1, builder: 6 } as Record<Personality, number>,
  // House: only when the food also covers the residents who would move in (builders build
  // ahead of the food and let the food wishes catch up).
  houseNeedsFoodCover: { merchant: true, warrior: true, builder: false } as Record<
    Personality,
    boolean
  >,
  // House: the food net per turn (after eating) the AI wants before it builds one.
  houseMinFoodNet: { merchant: 1, warrior: 1, builder: 0 } as Record<Personality, number>,

  // --- Preparing the city levels ---
  // Start the oil chain when a settlement has this many residents (Polis needs 20).
  oilChainResidents: 10,
  // Start the wine chain when a Polis has this many residents (Metropolis needs 50).
  wineChainResidents: 35,
  // Start the bronze chain when a Polis has this many residents (also needed for the wonder).
  bronzeChainResidents: 25,
  // Bronze in stock the AI aims for: advance to Metropolis / the wonder.
  bronzeStockTarget: { polis: 10, metropolis: 20 },
  // Net oil / wine per turn wanted after the city's own needs.
  oilNetTarget: 1,
  wineNetTarget: 1,

  // --- Optional buildings ---
  // Temple: build only if stone and oil stay above these amounts after paying.
  templeKeepStone: 10,
  templeKeepOil: 3,
  // Most temples per personality.
  maxTemples: { merchant: 1, warrior: 1, builder: 3 } as Record<Personality, number>,
  // Barracks: the turn from which the AI wants one (warriors early, others a bit later). Every
  // personality needs one for scouts, settlers and defenders.
  barracksStartTurn: { merchant: 20, warrior: 5, builder: 15 } as Record<Personality, number>,

  // --- Border towers ---
  // Build a tower when fewer free plains than this are left in the territory.
  freePlainsMin: 10,
  // A city with at most this many free plains/hills tiles builds a watchtower (see
  // `utility.towerCityFull`), as long as its level still allows one.
  towerWhenCityFree: 4,
  // That tower must claim at least this many new plains/hills tiles (a tower that only claims
  // ocean or mountains gives the city no room to build and would be wasted).
  towerCityFullMinOpen: 2,
  // A tower must claim at least this many new tiles.
  towerMinGain: 3,
  // Value of a newly claimed tile by terrain; terrain a wish needs counts `neededTerrainValue`.
  tileValue: { plains: 1.5, forest: 1, hills: 1, mountains: 1, coast: 0.1, ocean: 0.1 },
  neededTerrainValue: 6,
  // Value of a newly claimed plains tile for the last tower slot of a cramped city.
  crampedPlainsValue: 6,
  // Towers on plains cost a building spot: subtracted from the tower tile's score.
  towerOnPlainsPenalty: 1,
  // Stock the AI wants before building a tower just to expand.
  expandMinStock: { wood: 20, stone: 25 },

  // --- Placement ---
  // Score lost per new road tile a tile needs to reach the road network.
  roadTileCost: 3,
  // Score for building a resource building on its resource tile (keeps plains free).
  onResourceBonus: 4,
  // Score lost for building something else on coastal plains (reserved for fisheries) / hills.
  coastalPlainsPenalty: 3,
  hillsPenalty: 1,

  // --- Workers ---
  // Utility multiplier for a worker building in a city without free workers.
  noFreeWorkersFactor: 0.02,
  // ... when the city is growing and will get them soon.
  growingFactor: 0.5,
  // ... food buildings (they feed the growth, so they are only damped a little).
  foodNoWorkersFactor: 0.6,

  // --- Trading (only with a working marketplace) ---
  // Sell a good when the stock is above this ...
  sellAbove: 60,
  // ... down to this amount.
  sellKeep: 40,
  // Most lots (2 goods each) sold per action.
  sellMaxLots: 10,
  // Buy only if the blocked wish is short of at most this many goods in total ...
  buyMaxGoods: 4,
  // ... or this many when the AI is rich (it has at least `buyRichDrachmas`).
  buyMaxGoodsRich: 20,
  buyRichDrachmas: 200,
  // Buying food: a civilization with at least this many drachmas and a marketplace buys grain
  // when its farms and fisheries fall short by at most `foodBuyMaxDeficit` food per turn, so
  // its cities keep their residents (and build houses) although no land for farms is left.
  foodBuyMinDrachmas: 300,
  foodBuyMaxDeficit: 8,
  // It aims for this many turns of the deficit in stock, buying at most `foodBuyMaxPerTurn` goods.
  foodBuyTurns: 3,
  foodBuyMaxPerTurn: 12,
  // Drachmas the AI keeps for advancing before it buys goods.
  buyKeepDrachmas: 30,

  // --- Military: training, exploring, defending, attacking, settling (src/ai/units.ts etc.) ---
  military: {
    // Utility of the unit commands (no goods are spent, so they are compared with each other
    // and with the economy only through these numbers).
    utility: {
      // Settler: found the city / walk to the chosen site.
      foundCity: 820,
      settleWalk: 250,
      // Saving a city that is being captured (attacking the capturing unit or moving next to
      // it; also in peace time). Above every other command, training and building.
      rescue: 2000,
      // A defender steps onto the empty center of a city with enemies nearby. Above attacking
      // and walking to the post, below saving a city.
      holdCenter: 1000,
      // Attacks (+ damage bonus), capturing an empty enemy city, moving to a spot to attack.
      attack: 700,
      capture: 760,
      moveToAttack: 650,
      // Retreat of a badly wounded unit.
      retreat: 500,
      // Defenders walking to their post / army marching / army going home / scout exploring.
      defendPost: 280,
      march: 150,
      goHome: 140,
      explore: 120,
      // Safety: cancel an order that would end on an enemy city center in peace time.
      peaceGuard: 880,
      // Training wishes.
      trainSettler: 70,
      // Same, for a cramped city (see `crampedFreePlains`): beats most building wishes.
      trainSettlerCramped: 200,
      trainScout: 95,
      trainDefender: 90,
      trainDefenderUnderThreat: 400,
      trainAttacker: 65,
    },

    // --- Unit command tuning ---
    // Saving a city: utility = rescue + rescueKillBonus (the capturer dies) +
    // rescueNoCounterBonus (no counterattack) + damage. So killers go first, then units that
    // take no counterattack, then the strongest hits.
    rescueKillBonus: 200,
    rescueNoCounterBonus: 100,
    // Attack utility = attack + damage x attackDamageWeight - counter x attackCounterWeight
    // + attackKillBonus when the defender dies.
    attackDamageWeight: 10,
    attackCounterWeight: 5,
    attackKillBonus: 100,
    // Attacking an enemy watchtower: its utility is multiplied by this (below 1, so an attack on
    // a good unit target usually wins). A tower that would collapse still gets attackKillBonus.
    attackTowerFactor: 0.6,
    // Enemies farther than this (tiles) are not considered for moving into attack position.
    attackSearchRange: 8,
    // Attack position value: damage - counter + terrain cover + kill bonus - move cost x penalty.
    positionKillBonus: 3,
    positionCostPenalty: 0.1,
    // Army units farther than this from the target city march; closer ones fight.
    marchStopDistance: 2,
    // The army considers this many target cities for marching orders.
    marchTargets: 2,
    // Utility: unpause the buildings once the wonder is complete / pause one for the crew.
    unpauseUtility: 200,
    pauseUtility: 300,
    // Settler founds a city here although no site was good enough.
    foundAnywhereUtility: 200,
    // Radius (tiles) around a site that counts for its score.
    settleSiteRadius: 2,

    // --- Training ---
    // Scouts: alive + ordered at most this many; a second one only from `scoutSecondTurn` while
    // less than `scoutSecondBelow` of the map is explored. No scouts once this much is explored.
    scoutsWanted: 1,
    scoutSecondTurn: 15,
    scoutSecondBelow: 0.45,
    scoutStopExplored: 0.7,
    // Defenders (combat units) per city, by personality; +1 when enemy units are near the city.
    defendersPerCity: { merchant: 1, warrior: 2, builder: 1 } as Record<Personality, number>,
    threatRadius: 4,
    threatExtraDefenders: 1,
    // The army (combat units on top of the defenders): from this turn on the AI trains this many,
    // one more every `armyGrowEvery` turns, up to `armyMaxSize`.
    armyStartTurn: { merchant: 70, warrior: 10, builder: 50 } as Record<Personality, number>,
    armySize: { merchant: 3, warrior: 4, builder: 3 } as Record<Personality, number>,
    armyGrowEvery: 20,
    armyMaxSize: 8,
    // Bronze in stock the AI aims for once it has a barracks (units cost bronze).
    bronzeTarget: { merchant: 4, warrior: 12, builder: 6 } as Record<Personality, number>,
    // A Polis trains hoplites for defense when the stock holds at least this much bronze.
    hopliteMinBronze: 4,
    // Food left per turn after the extra unit has eaten (production - residents - all units).
    // Warriors accept a small food deficit while the food stock is at least `unitFoodStockMin`.
    unitFoodMargin: { merchant: 0, warrior: -2, builder: 0 } as Record<Personality, number>,
    unitFoodStockMin: 20,
    // Soldiers' pay: the AI trains a combat unit only if its drachma income per turn, after the
    // pay of all units (also the ones in training) and this new one, stays at least this high.
    // This caps the army by the money. Warriors accept a small deficit while the stock is big.
    unitPayMargin: { merchant: 0, warrior: -1, builder: 0 } as Record<Personality, number>,
    // The income may be this much below the margin while the drachma stock is at least
    // `unitPayStockMin` (only warriors use this slack).
    unitPayStockSlack: { merchant: 0, warrior: 1, builder: 0 } as Record<Personality, number>,
    unitPayStockMin: 60,
    // The food wishes plan for this many wanted-but-missing units at most (they will eat).
    unitFoodPlanCap: 4,

    // --- Offense (only after the peace time) ---
    // The army needs this many units to march out (fewer once its units are at the target).
    armyMinSize: 3,
    armyMinSizeEngaged: 1,
    // Own units this close to the target city count as "engaged".
    engageRadius: 3,
    // Strength (attack x HP share) of visible enemy units within this distance of the target.
    targetStrengthRadius: 4,
    // City and watchtower fire (docs/GAME_DESIGN.md, section 7) counts as enemy strength when the
    // army judges an attack: strength added = fire damage per turn x this weight, for the city
    // center and the known watchtowers of the target city. Fire never misses and cannot be
    // answered, so the army wants a bigger edge against a city that shoots hard.
    fireStrengthWeight: 1,
    // Strength assumed for a target city whose center is not in sight.
    assumedCityDefense: 4,
    // The army strength must be at least this many times the enemy strength near the target.
    attackRatio: { merchant: 4, warrior: 0.8, builder: 3 } as Record<Personality, number>,
    // ... times this factor once units are already fighting at the target.
    engagedRatioFactor: 0.5,
    // Units below this share of their HP leave the fight and go home; they only rejoin the
    // army once healed to `rejoinHp`.
    retreatHp: 0.4,
    rejoinHp: 0.75,

    // --- Exploring ---
    // Frontier tiles tried per scout (nearest first), and the distance two scouts keep apart.
    frontierTries: 4,
    // Soft penalty on the explore utility of a spot within the range of a known enemy city or
    // watchtower: the scout would be shot there. A spot is still used if nothing better exists.
    fireAvoidPenalty: 60,
    scoutSpread: 5,

    // --- Settling ---
    // A city may send out a settler once it has this many residents and the food surplus of the
    // residents (units not counted) is at least `expandMinFoodNet`.
    expandMinResidents: 8,
    expandMinFoodNet: 0,
    // A city is cramped when its territory has fewer free plains than this (plains without a
    // building or road). A cramped city sends out settlers although the food surplus is too
    // small and although it waits to advance: it cannot grow where it stands.
    crampedFreePlains: 3,
    // A cramped civilization without a barracks keeps its last free plains tiles (at most this
    // many) for the barracks: no house is built there.
    crampedBarracksPlains: 1,
    // While a city only waits for goods to advance (enough residents, enough oil or wine made)
    // no settlers go out: they cost goods, too. Unless the city is this big.
    expandWaitResidents: 40,
    // Most cities per personality.
    maxCities: { merchant: 2, warrior: 3, builder: 4 } as Record<Personality, number>,
    // A civilization counts as cramped for the extra cities below when EVERY city has fewer free
    // plains/hills tiles than this (a bit looser than `crampedFreePlains`: a handful of lone
    // tiles is not room for farms and houses).
    extraCitiesFreePlains: 10,
    // While every city of the civilization is cramped in that sense the cap above may be exceeded by this many cities: new land is the
    // only way to keep growing.
    extraCitiesWhenCramped: 2,
    // ... but only from this turn on: before it the civilization builds its army and the cities it
    // has (the freeze this fixes happens later).
    extraCitiesFromTurn: 40,
    // A city site needs at least this many plains/hills tiles (free, in the site radius):
    // without them the new city can never build houses and stays tiny.
    settleMinOpenLand: 5,
    // Site: preferred and largest distance from the nearest own city center.
    settlePreferredDistance: 6,
    settleMaxDistance: 10,
    // Site score: value of each tile in radius 2 (not foreign), minus penalties.
    settleTileValue: {
      plains: 1,
      forest: 1.2,
      hills: 1.5,
      mountains: 1.2,
      coast: 1,
      ocean: 0.1,
    },
    settleDistancePenalty: 1,
    settlePathPenalty: 0.3,
    // Known enemy city centers closer than this make a site worse (per missing tile).
    settleEnemyDistance: 7,
    settleEnemyPenalty: 1,
    // Sites scoring less than this are not used.
    settleMinScore: 8,
    // Alternatives tried when the best site cannot be reached.
    settleTries: 3,

    // --- Wonder crew ---
    // Value of keeping a building staffed while the wonder lacks workers (low = paused first).
    // Food buildings and the wonder itself are never paused; unlisted buildings are never paused.
    wonderPauseValue: {
      marketplace: 1,
      temple: 2,
      mine: 3,
      smelter: 3,
      quarry: 4,
      sawmill: 5,
      woodcutter: 6,
      vineyard: 8,
      winery: 8,
      oliveGrove: 9,
      oilPress: 9,
    } as Partial<Record<string, number>>,
    // Most buildings of one city paused for the wonder.
    wonderMaxPaused: 4,
  },

  // --- Personality weights (multiply the base utility of that wish) ---
  weights: {
    merchant: {
      house: 1,
      marketplace: 2.5,
      trade: 2,
      temple: 1,
      wonder: 0.6,
      barracks: 0.35,
      expand: 1,
    },
    warrior: {
      house: 1,
      marketplace: 0.7,
      trade: 1,
      temple: 0.8,
      wonder: 0.6,
      barracks: 1,
      expand: 1.2,
    },
    builder: {
      house: 1.4,
      marketplace: 1,
      trade: 1,
      temple: 1.6,
      wonder: 1.6,
      barracks: 0.35,
      expand: 1.4,
    },
  } as Record<Personality, Record<PersonalityWish, number>>,
};
