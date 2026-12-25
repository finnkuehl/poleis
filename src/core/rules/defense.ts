// City and watchtower fire (docs/GAME_DESIGN.md, section 7: city and tower fire).

import { militaryConfig } from '../../data';
import { distance } from '../hex';
import { tileIndex } from '../map';
import {
  isPassive,
  type Building,
  type City,
  type GameState,
  type PlayerId,
  type Unit,
} from '../state';
import { addEvent, playersSeeing } from './events';
import { pruneUnits } from './movement';

/** Damage of one shot of the building (city centers by level, watchtowers fixed). */
export function shotDamage(state: GameState, building: Building): number {
  const cfg = militaryConfig.defense;
  if (building.type === 'borderTower') return cfg.towerDamage;
  const city = state.cities.find((c) => c.id === building.id);
  return city ? cfg.cityDamage[city.level] : 0;
}

/**
 * Picks the target of a shooter at `from`: enemy units within range that are alive and not
 * passengers (their ship takes the shot). `city` is the shooter's own city (the center itself,
 * or the city whose land the tower stands on): the unit capturing it is not a target for it
 * (towers of other cities may still shoot that unit). Order: lowest HP, then the nearest, then
 * the lowest id. Returns undefined if nothing is in range.
 */
export function pickTarget(
  state: GameState,
  player: PlayerId,
  from: Building['hex'],
  city: City | undefined,
): Unit | undefined {
  const candidates = state.units.filter(
    (u) =>
      u.owner !== player &&
      u.hp > 0 &&
      u.aboard === null &&
      (city === undefined || u.capturing !== city.id) &&
      distance(from, u.hex) <= militaryConfig.defense.range,
  );
  candidates.sort(
    (a, b) => a.hp - b.hp || distance(from, a.hex) - distance(from, b.hex) || a.id - b.id,
  );
  return candidates[0];
}

/**
 * Start of the player's turn: every city center of the player shoots once, then every
 * watchtower (each group by building id ascending), each at the best enemy unit in range.
 * No counterattack. Dead units (and the passengers of sunk ships) are removed right after
 * each shot. No fire in peace time (before `defenseFromTurn`; the passive test-mode enemy
 * always fires). A city and its own towers skip the unit capturing that city (see `pickTarget`);
 * shots never cancel a capture (`capturing` is left alone). Mutates.
 */
export function runDefense(state: GameState, player: PlayerId): void {
  // Peace time: no fire before `defenseFromTurn`, except the passive test-mode enemy.
  const me = state.players.find((p) => p.id === player);
  if (state.turn < militaryConfig.defense.defenseFromTurn && !(me && isPassive(me))) return;
  const own = state.buildings.filter((b) => b.owner === player);
  const shooters = [
    ...own.filter((b) => b.type === 'cityCenter').sort((a, b) => a.id - b.id),
    ...own.filter((b) => b.type === 'borderTower').sort((a, b) => a.id - b.id),
  ];
  for (const b of shooters) {
    // A city center is its own city; a tower belongs to the city whose territory it stands on.
    const cityId = b.type === 'cityCenter' ? b.id : state.tileCity[tileIndex(state.map, b.hex)];
    const city = state.cities.find((c) => c.id === cityId);
    const target = pickTarget(state, player, b.hex, city);
    if (!target) continue;
    const damage = Math.min(shotDamage(state, b), target.hp);
    target.hp -= damage;
    // A unit on a move order was hit: the order stops at the start of its turn (see walkOrder).
    // An army that already knew of this shooter's fire marches on (`shooters`, group orders).
    if (target.order && !target.order.shooters?.includes(b.id)) target.order.shot = true;
    // Being hit ends the guard duty.
    delete target.guard;
    const killed = target.hp <= 0;
    // A dead unit cannot tell anyone: its companions take the alarm, so the army still stops.
    const group = target.order?.group;
    if (killed && group !== undefined) {
      for (const u of state.units) {
        if (u.owner === target.owner && u.order?.group === group) u.order.shot = true;
      }
    }
    addEvent(state, {
      type: 'defenseShot',
      turn: state.turn,
      shooter: player,
      victim: target.owner,
      source: b.type === 'cityCenter' ? 'city' : 'tower',
      unit: target.type,
      hex: target.hex,
      damage,
      killed,
      seenBy: playersSeeing(state, target.hex, [player, target.owner]),
    });
    if (killed) pruneUnits(state);
  }
}

/**
 * Start of the player's turn: damaged watchtowers of the player regain `towerRepair` health.
 * At full health the `hp` field is removed again (keeps saves small). Mutates.
 */
export function repairTowers(state: GameState, player: PlayerId): void {
  const cfg = militaryConfig.defense;
  for (const b of state.buildings) {
    if (b.owner !== player || b.type !== 'borderTower' || b.hp === undefined) continue;
    const hp = Math.min(cfg.towerHp, b.hp + cfg.towerRepair);
    if (hp >= cfg.towerHp) delete b.hp;
    else b.hp = hp;
  }
}
