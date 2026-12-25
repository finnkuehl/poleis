// Combat (docs/GAME_DESIGN.md, section 7: combat formula).

import { militaryConfig, TERRAIN, UNITS } from '../../data';
import { distance, hexEquals } from '../hex';
import { terrainAt } from '../map';
import type { Building, GameState, Unit } from '../state';
import { reachableTiles } from './movement';

export interface CombatPreview {
  /** Damage the defender takes. */
  damage: number;
  /** Damage the attacker takes in return (0 = no counterattack). */
  counter: number;
  defenderDies: boolean;
  attackerDies: boolean;
}

/** Predicts a fight between two units (no state change). */
export function combatPreview(
  state: GameState,
  attackerId: number,
  defenderId: number,
): CombatPreview {
  const a = state.units.find((u) => u.id === attackerId);
  const d = state.units.find((u) => u.id === defenderId);
  if (!a || !d) throw new Error('combatPreview: unknown unit');
  const aDef = UNITS[a.type];
  const dDef = UNITS[d.type];
  const terrain = terrainAt(state.map, d.hex);
  const terrainBonus = (terrain && TERRAIN[terrain].defenseBonus) ?? 1;
  // A unit defending on any city center counts as walled.
  const walled = state.buildings.some((b) => b.type === 'cityCenter' && hexEquals(b.hex, d.hex));
  const attackPower = aDef.attack * (a.hp / aDef.hp);
  const defensePower =
    dDef.defense * (d.hp / dDef.hp) * terrainBonus * (walled ? militaryConfig.wallBonus : 1);
  const total = attackPower + defensePower;
  const damage =
    total > 0 ? Math.round((attackPower / total) * aDef.attack * militaryConfig.damageFactor) : 0;
  const defenderDies = damage >= d.hp;
  let counter = 0;
  if (!defenderDies && dDef.range > 0 && distance(a.hex, d.hex) <= dDef.range && total > 0) {
    counter = Math.round((defensePower / total) * dDef.defense * militaryConfig.damageFactor);
  }
  return { damage, counter, defenderDies, attackerDies: counter >= a.hp };
}

/**
 * Enemy units the unit can attack right now (needs range > 0 and no attack yet this turn).
 * Passengers cannot be attacked (the ship takes the hit), passengers cannot attack, and only
 * units that attack ships (trireme, archers) may target ships.
 */
export function attackTargets(state: GameState, unitId: number): Unit[] {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || unit.attacked || unit.aboard !== null) return [];
  const def = UNITS[unit.type];
  if (def.range <= 0) return [];
  return state.units.filter(
    (u) =>
      u.owner !== unit.owner &&
      u.aboard === null &&
      (def.attacksShips || UNITS[u.type].domain === 'land') &&
      distance(unit.hex, u.hex) <= def.range,
  );
}

/**
 * Can the unit attack this enemy unit this turn, from where it stands or after one move? Same
 * preconditions as `attackTargets`. Moves that end in boarding or landing do not count, and
 * enemy units the owner cannot see do not block the way (nothing hidden leaks).
 */
export function canStrike(state: GameState, unitId: number, targetId: number): boolean {
  const unit = state.units.find((u) => u.id === unitId);
  const target = state.units.find((u) => u.id === targetId);
  if (!unit || !target || unit.attacked || unit.aboard !== null) return false;
  if (target.owner === unit.owner || target.aboard !== null) return false;
  const def = UNITS[unit.type];
  if (def.range <= 0) return false;
  if (!def.attacksShips && UNITS[target.type].domain === 'sea') return false;
  const inRange = (from: Unit['hex']): boolean => {
    const d = distance(from, target.hex);
    return d >= 1 && d <= def.range;
  };
  return (
    inRange(unit.hex) ||
    reachableTiles(state, unitId, { ignoreHiddenUnits: true }).some(
      (t) => t.kind === undefined && inRange(t.hex),
    )
  );
}

/** Current health of a watchtower (`hp` missing = full health). */
export function towerHp(b: Building): number {
  return b.hp ?? militaryConfig.defense.towerHp;
}

/**
 * Predicts an attack on an enemy watchtower (no state change). Same formula as a unit fight;
 * a tower never fires back during the attack (it shoots at the start of its owner's turn).
 */
export function towerCombatPreview(
  state: GameState,
  attackerId: number,
  buildingId: number,
): CombatPreview {
  const a = state.units.find((u) => u.id === attackerId);
  const b = state.buildings.find((x) => x.id === buildingId);
  if (!a || !b) throw new Error('towerCombatPreview: unknown unit or building');
  const cfg = militaryConfig.defense;
  const aDef = UNITS[a.type];
  const terrain = terrainAt(state.map, b.hex);
  const terrainBonus = (terrain && TERRAIN[terrain].defenseBonus) ?? 1;
  const hp = towerHp(b);
  const attackPower = aDef.attack * (a.hp / aDef.hp);
  const defensePower = cfg.towerDefense * (hp / cfg.towerHp) * terrainBonus;
  const total = attackPower + defensePower;
  const damage =
    total > 0 ? Math.round((attackPower / total) * aDef.attack * militaryConfig.damageFactor) : 0;
  return { damage, counter: 0, defenderDies: damage >= hp, attackerDies: false };
}

/**
 * Enemy watchtowers the unit can attack right now (same preconditions as `attackTargets`:
 * range > 0, no attack yet this turn, not a passenger). A tower is attacked from another tile,
 * like a unit: a unit standing on the tower's tile has to step off first.
 */
export function towerTargets(state: GameState, unitId: number): Building[] {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || unit.attacked || unit.aboard !== null) return [];
  const range = UNITS[unit.type].range;
  if (range <= 0) return [];
  return state.buildings.filter((b) => {
    if (b.type !== 'borderTower' || b.owner === unit.owner) return false;
    const d = distance(unit.hex, b.hex);
    return d >= 1 && d <= range;
  });
}
