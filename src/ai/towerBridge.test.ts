// An enemy watchtower on a one-tile land bridge blocks movement: the AI marches up to it and
// attacks it instead of waiting forever.

import { describe, expect, it } from 'vitest';
import { applyAction } from '../core/actions';
import { distance } from '../core/hex';
import type { GameState } from '../core/state';
import { addBuilding, addCity, addUnit, at, makeTestState } from '../core/testing';
import { aiConfig } from '../data';
import { buildContext } from './context';
import { unitCandidates } from './units';

/** Land on both sides of a one-tile bridge at column 6 (row 1); the enemy tower stands on it. */
function bridgeWorld(
  rows = ['pppppoppppppp', 'ppppppppppppp', 'pppppoppppppp'],
  tower = at(5, 1),
  enemyCity = at(12, 1),
): GameState {
  const s = makeTestState(rows);
  s.players[0].civ = 'sparta';
  s.players.push({
    id: 1,
    isHuman: false,
    civ: 'athens',
    name: '',
    color: 1,
    alive: true,
    goods: { ...s.players[0].goods },
    explored: s.map.tiles.map(() => true),
    eventsSeen: 0,
  });
  s.turn = aiConfig.peaceUntilTurn + 5;
  addCity(s, at(0, 1), { radius: 1 });
  addCity(s, enemyCity, { owner: 1, radius: 1 });
  addBuilding(s, 'borderTower', tower, 1);
  for (const [c, r] of [
    [1, 0],
    [1, 1],
    [1, 2],
    [2, 0],
    [2, 1],
    [2, 2],
    [3, 0],
    [3, 1],
    [3, 2],
  ]) {
    addUnit(s, 'hoplite', at(c, r));
  }
  return s;
}

describe('AI army and a tower on a land bridge', () => {
  it('marches next to the tower, then attacks it', () => {
    const s = bridgeWorld();
    const tower = at(5, 1);
    const march = unitCandidates(buildContext(s, 0)).filter(
      (c) => c.action?.type === 'setOrder' && c.reason.includes('watchtower'),
    );
    expect(march.length).toBeGreaterThan(0);
    const order = march[0].action!;
    if (order.type !== 'setOrder') throw new Error('expected a move order');
    expect(distance(order.to, tower)).toBe(1);

    // Once a unit stands next to the tower it offers the attack on it.
    const moved = applyAction(s, order);
    expect(moved.ok).toBe(true);
    const next = moved.ok ? moved.state : s;
    const unit = next.units.find((u) => u.id === order.unitId)!;
    unit.hex = order.to;
    const attacks = unitCandidates(buildContext(next, 0)).filter(
      (c) => c.action?.type === 'attackTower',
    );
    expect(attacks.length).toBeGreaterThan(0);
    expect(applyAction(next, attacks[0].action!).ok).toBe(true);
  });
});

describe('AI army, a long bridge and an own unit standing on it', () => {
  /** Columns 5 to 11 are a one-tile bridge; the enemy tower stands at its far end. */
  function longBridge(): GameState {
    const water = 'pppppooooooopppppp';
    const s = bridgeWorld([water, 'p'.repeat(18), water], at(11, 1), at(16, 1));
    // A wounded unit that stays where it is.
    addUnit(s, 'hoplite', at(6, 1));
    s.units[s.units.length - 1].hp = 3;
    return s;
  }

  it('still marches on the tower', () => {
    const marches = unitCandidates(buildContext(longBridge(), 0)).filter(
      (c) => c.action?.type === 'setOrder' && c.reason.includes('watchtower'),
    );
    expect(marches.length).toBeGreaterThan(0);
  });
});
