// "Can a city be founded on this tile?" for a settler that is not standing there yet.
import { checkFoundCity } from '../core/rules/found';
import { hexEquals, type Hex } from '../core/hex';
import { tileIndex } from '../core/map';
import type { GameState, PlayerId } from '../core/state';

/** `unknown`: the tile is unexplored, so nothing may be said about it. */
export type SpotVerdict = 'ok' | 'no' | 'unknown';

/**
 * Could `unitId` found a city on `hex`? Uses the core founding check as if the settler stood
 * there, but only with what the player knows: an unexplored tile gives `unknown`, and cities
 * whose center tile is unexplored are ignored (the answer must not reveal them).
 */
export function foundSpotVerdict(
  state: GameState,
  player: PlayerId,
  unitId: number,
  hex: Hex,
): SpotVerdict {
  const i = tileIndex(state.map, hex);
  if (i < 0) return 'no';
  const explored = state.players.find((p) => p.id === player)?.explored;
  if (explored?.[i] !== true) return 'unknown';
  const known: GameState = {
    ...state,
    cities: state.cities.filter(
      (c) => c.owner === player || explored[tileIndex(state.map, c.center)] === true,
    ),
    units: state.units.map((u) =>
      u.id === unitId && !hexEquals(u.hex, hex) ? { ...u, hex, aboard: null } : u,
    ),
  };
  return checkFoundCity(known, player, unitId) === null ? 'ok' : 'no';
}
