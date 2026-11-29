// Fire zones: the tiles an enemy city center or watchtower can shoot at (docs/GAME_DESIGN.md,
// section 7: city and tower fire). Fog-fair: only shooters on tiles the player has explored count.

import { militaryConfig } from '../../data';
import { distance, type Hex } from '../hex';
import { hexAtIndex, tileIndex } from '../map';
import { isPassive, type Building, type GameState, type PlayerId } from '../state';

/**
 * Buildings of other alive players that shoot (city centers and watchtowers) and stand on a tile
 * the player has explored. Sorted by building id.
 */
export function knownEnemyShooterBuildings(state: GameState, player: PlayerId): Building[] {
  const alive = new Set(state.players.filter((p) => p.alive).map((p) => p.id));
  const explored = state.players.find((p) => p.id === player)?.explored;
  // Nothing fires in peace time (see runDefense). The zone appears one turn early so that units
  // do not walk in just before the peace ends. The passive test-mode enemy fires from turn 1.
  const fireStarted = state.turn >= militaryConfig.defense.defenseFromTurn - 1;
  const passive = new Set(state.players.filter(isPassive).map((p) => p.id));
  return state.buildings
    .filter(
      (b) =>
        b.owner !== player &&
        alive.has(b.owner) &&
        (fireStarted || passive.has(b.owner)) &&
        (b.type === 'cityCenter' || b.type === 'borderTower') &&
        explored?.[tileIndex(state.map, b.hex)],
    )
    .sort((a, b) => a.id - b.id);
}

/** Can one of the shooters hit this tile? */
export function inFireRange(shooters: readonly Building[], h: Hex): boolean {
  return shooters.some((b) => distance(b.hex, h) <= militaryConfig.defense.range);
}

/** Per tile index: is the tile within shooting range of a known enemy city center or watchtower? */
export function fireZone(state: GameState, player: PlayerId): boolean[] {
  const shooters = knownEnemyShooterBuildings(state, player);
  const zone = state.map.tiles.map(() => false);
  if (shooters.length === 0) return zone;
  for (let i = 0; i < zone.length; i++) zone[i] = inFireRange(shooters, hexAtIndex(state.map, i));
  return zone;
}
