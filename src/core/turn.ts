// endTurn(state): production, consumption, growth, next player.

import { GOOD_IDS, type Goods } from '../data';
import { isPassive, type GameState } from './state';
import { runPopulation } from './rules/population';
import { runProduction } from './rules/production';
import { updateAllExplored } from './rules/vision';
import { captureCities } from './rules/capture';
import { runDefense } from './rules/defense';
import { eliminatePlayers } from './rules/elimination';
import {
  checkEliminationResult,
  declarePointsVictory,
  declareWonderVictory,
  pastTurnLimit,
} from './rules/victory';
import { runMoveOrders } from './rules/orders';
import { wakeGuards } from './rules/guard';
import { repairTowers } from './rules/defense';
import { healAndResetUnits, runUpkeep, spawnUnits } from './rules/units';

/**
 * Ends the current player's turn and returns the new state (the input stays untouched).
 * The turn passes to the next alive, non-passive player in `players` order; when the order
 * wraps around, the turn counter goes up. Then the start-of-turn sequence runs for the
 * new current player. When a human ends the turn, their news cursor moves to the end of the event
 * list and the events every alive human has seen are dropped.
 */
export function endTurn(state: GameState): GameState {
  const next = structuredClone(state);
  markNewsSeen(next);
  countIdleSettlers(next);
  const previous = { turn: next.turn, currentPlayer: next.currentPlayer };
  advanceToNextPlayer(next);
  // The turn limit is over: the game ends on points and does not enter the next turn.
  if (pastTurnLimit(next, next.turn)) {
    next.turn = previous.turn;
    next.currentPlayer = previous.currentPlayer;
    declarePointsVictory(next, next.turn);
    return next;
  }
  const player = next.currentPlayer;
  const stock = next.players.find((p) => p.id === player)?.goods;
  if (!stock) throw new Error(`Unknown player ${player}`);
  const before = { ...stock };
  // Start of the player's turn (docs/GAME_DESIGN.md, section 2):
  // Test mode: the passive enemy never takes a turn, so its cities and towers shoot at the start
  // of the human's turn instead, before the capture (as in a real game). A city and its own
  // towers never shoot the unit that is capturing that city.
  if (next.players.find((p) => p.id === player)?.isHuman) {
    for (const p of next.players) if (p.alive && isPassive(p)) runDefense(next, p.id);
  }
  // Units standing on an enemy city center take it over.
  const captured = captureCities(next, player);
  // Players without a city are out of the game.
  eliminatePlayers(next, player);
  checkEliminationResult(next);
  // The player's cities and watchtowers shoot (also the ones just captured); this is before the own units
  // heal, spawn and walk, so the enemies they shoot at are exactly the ones standing there.
  runDefense(next, player);
  // Units first: heal, reset, new units appear.
  healAndResetUnits(next, player);
  // Damaged watchtowers of the player repair.
  repairTowers(next, player);
  const spawned = spawnUnits(next, player);
  // Units with a move order continue walking.
  const orders = runMoveOrders(next, player);
  // Guards with a new enemy in sight report back.
  const woken = wakeGuards(next, player);
  // Then production, consumption, growth and taxes; the units eat last (after the residents).
  const eventsBefore = next.events.length;
  const report = runProduction(next, player);
  if (next.events.slice(eventsBefore).some((e) => e.type === 'wonderCompleted')) {
    declareWonderVictory(next, player);
  }
  report.cities = runPopulation(next, player);
  report.units = { spawned, ...runUpkeep(next, player, stock) };
  // Combined net change of production, population and upkeep.
  const delta: Goods = {};
  for (const id of GOOD_IDS) {
    const d = stock[id] - before[id];
    if (d !== 0) delta[id] = d;
  }
  report.delta = delta;
  report.captured = captured;
  report.orders = orders;
  report.woken = woken;
  next.lastReport = report;
  updateAllExplored(next);
  return next;
}

/**
 * News cursor: the human who ends the turn has seen all events so far. Then the events that
 * every alive human has seen (the minimum cursor) are dropped and all cursors shift down.
 * Dead humans do not block the pruning. With one human the list is simply cleared.
 */
function markNewsSeen(state: GameState): void {
  const current = state.players.find((p) => p.id === state.currentPlayer);
  if (!current?.isHuman) return;
  current.eventsSeen = state.events.length;
  const humans = state.players.filter((p) => p.isHuman);
  const alive = humans.filter((p) => p.alive);
  const seenByAll = Math.min(...(alive.length > 0 ? alive : humans).map((p) => p.eventsSeen));
  if (seenByAll <= 0) return;
  state.events = state.events.slice(seenByAll);
  for (const p of humans) p.eventsSeen = Math.max(0, p.eventsSeen - seenByAll);
}

/**
 * Settlers of the player who ends the turn: +1 idle turn when they have no order and neither
 * moved nor acted this turn and are not on guard; otherwise the counter is reset (a founding settler is gone anyway).
 */
function countIdleSettlers(state: GameState): void {
  for (const u of state.units) {
    if (u.owner !== state.currentPlayer || u.type !== 'settler') continue;
    if (!u.order && !u.guard && !u.acted && !u.hasMoved && u.aboard === null)
      u.idleTurns = (u.idleTurns ?? 0) + 1;
    else delete u.idleTurns;
  }
}

/** Sets `currentPlayer` to the next alive, non-passive player; raises `turn` when the order wraps. */
function advanceToNextPlayer(state: GameState): void {
  const count = state.players.length;
  const index = Math.max(
    0,
    state.players.findIndex((p) => p.id === state.currentPlayer),
  );
  for (let step = 1; step <= count; step++) {
    const candidate = state.players[(index + step) % count];
    if (!candidate.alive || isPassive(candidate)) continue;
    if (index + step >= count) state.turn += 1;
    state.currentPlayer = candidate.id;
    return;
  }
  // Nobody can play: only the counter moves on.
  state.turn += 1;
}
