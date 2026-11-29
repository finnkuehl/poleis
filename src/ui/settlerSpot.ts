// "Can a city be founded on this tile?" for a settler that is not standing there yet.
import { checkFoundCity } from '../core/rules/found';
import { hexEquals, type Hex } from '../core/hex';
import { tileIndex } from '../core/map';
import type { GameState, PlayerId } from '../core/state';

/**
 * true if `unitId` could found a city on `hex` (plains, far enough from every city, free tile,
 * not foreign land) and the player has explored the tile. Uses the core founding check as if the
 * settler stood there.
 */
export function canFoundCityAt(
  state: GameState,
  player: PlayerId,
  unitId: number,
  hex: Hex,
): boolean {
  const i = tileIndex(state.map, hex);
  if (i < 0) return false;
  if (state.players.find((p) => p.id === player)?.explored[i] !== true) return false;
  const moved: GameState = {
    ...state,
    units: state.units.map((u) =>
      u.id === unitId && !hexEquals(u.hex, hex) ? { ...u, hex, aboard: null } : u,
    ),
  };
  return checkFoundCity(moved, player, unitId) === null;
}
