import { describe, expect, it } from 'vitest';
import { militaryConfig } from '../../data';
import { applyAction } from '../actions';
import type { GameState } from '../state';
import { addBuilding, addCity, addUnit, at, makeTestState } from '../testing';
import { endTurn } from '../turn';
import { towerCombatPreview, towerHp, towerTargets } from './combat';
import { towerUsage } from './placement';

/** 7x3 map: plains, one hills tile at (4,1). Human = 0, enemy = 1 with a city and territory. */
function world() {
  const s = makeTestState(['ppppppp', 'pppphpp', 'ppppppp'], { ownAll: false });
  s.players.push({
    id: 1,
    isHuman: false,
    civ: 'sparta',
    name: '',
    color: 1,
    alive: true,
    goods: { ...s.players[0].goods },
    explored: s.map.tiles.map(() => false),
    lowPriorityGoods: [],
  });
  // The human needs a city of its own so it is not eliminated when turns pass.
  addCity(s, at(0, 2), { radius: 1 });
  const cityId = addCity(s, at(5, 0), { owner: 1, radius: 2 });
  const plainsTower = addBuilding(s, 'borderTower', at(3, 1), 1);
  const hillsTower = addBuilding(s, 'borderTower', at(4, 1), 1);
  return { s, cityId, plainsTower, hillsTower };
}

const attack = (s: GameState, unitId: number, buildingId: number) =>
  applyAction(s, { type: 'attackTower', unitId, buildingId });

describe('towerCombatPreview', () => {
  it('spearman and hoplite vs a full tower: 5 on plains, 4 on hills, no counter', () => {
    const { s, plainsTower, hillsTower } = world();
    const spear = addUnit(s, 'spearman', at(2, 1));
    const hop = addUnit(s, 'hoplite', at(2, 1));
    for (const unit of [spear, hop]) {
      expect(towerCombatPreview(s, unit, plainsTower)).toEqual({
        damage: 5,
        counter: 0,
        defenderDies: false,
        attackerDies: false,
      });
      expect(towerCombatPreview(s, unit, hillsTower).damage).toBe(4);
    }
  });

  it('a horseman hits harder; a damaged tower is weaker', () => {
    const { s, plainsTower } = world();
    const horse = addUnit(s, 'horseman', at(2, 1));
    expect(towerCombatPreview(s, horse, plainsTower).damage).toBe(8);
    s.buildings.find((b) => b.id === plainsTower)!.hp = 3;
    const p = towerCombatPreview(s, horse, plainsTower);
    expect(p.defenderDies).toBe(true);
  });
});

describe('towerTargets', () => {
  it('lists enemy towers in range only, never for units that already attacked', () => {
    const { s, plainsTower } = world();
    const near = addUnit(s, 'spearman', at(2, 1));
    const far = addUnit(s, 'spearman', at(0, 1));
    const done = addUnit(s, 'spearman', at(2, 1), { attacked: true });
    expect(towerTargets(s, near).map((b) => b.id)).toEqual([plainsTower]);
    expect(towerTargets(s, far)).toEqual([]);
    expect(towerTargets(s, done)).toEqual([]);
  });

  it('own towers and other buildings are no targets', () => {
    const { s } = world();
    addBuilding(s, 'borderTower', at(1, 1), 0);
    const u = addUnit(s, 'archer', at(2, 1));
    expect(towerTargets(s, u).every((b) => b.owner === 1 && b.type === 'borderTower')).toBe(true);
  });
});

describe('attackTower action', () => {
  it('reduces the tower health, no counter, and ends the unit', () => {
    const { s, plainsTower } = world();
    const u = addUnit(s, 'spearman', at(2, 1));
    const r = attack(s, u, plainsTower);
    if (!r.ok) throw new Error(r.error.code);
    const tower = r.state.buildings.find((b) => b.id === plainsTower)!;
    expect(tower.hp).toBe(militaryConfig.defense.towerHp - 5);
    expect(towerHp(tower)).toBe(5);
    const unit = r.state.units.find((x) => x.id === u)!;
    expect(unit.hp).toBe(10);
    expect(unit.attacked).toBe(true);
    expect(unit.acted).toBe(true);
    expect(unit.movesLeft).toBe(0);
    const ev = r.state.events.find((e) => e.type === 'towerAttack');
    expect(ev).toMatchObject({ attacker: 0, defender: 1, damage: 5, destroyed: false });
    // One attack per turn.
    const again = attack(r.state, u, plainsTower);
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error.code).toBe('alreadyAttacked');
  });

  it('destroys the tower at 0 health; the land stays and the slot is free', () => {
    const { s, cityId, plainsTower } = world();
    s.buildings.find((b) => b.id === plainsTower)!.hp = 4;
    const territoryBefore = [...s.territory];
    const tileCityBefore = [...s.tileCity];
    const usedBefore = towerUsage(s, 1, cityId).used;
    const u = addUnit(s, 'spearman', at(2, 1));
    const r = attack(s, u, plainsTower);
    if (!r.ok) throw new Error(r.error.code);
    expect(r.state.buildings.some((b) => b.id === plainsTower)).toBe(false);
    expect(r.state.territory).toEqual(territoryBefore);
    expect(r.state.tileCity).toEqual(tileCityBefore);
    expect(towerUsage(r.state, 1, cityId).used).toBe(usedBefore - 1);
    expect(r.state.events.find((e) => e.type === 'towerAttack')).toMatchObject({
      destroyed: true,
    });
  });

  it('rejects own towers, other buildings, range, passengers and foreign units', () => {
    const { s, cityId, plainsTower } = world();
    const own = addBuilding(s, 'borderTower', at(1, 1), 0);
    const u = addUnit(s, 'spearman', at(2, 1));
    const far = addUnit(s, 'spearman', at(0, 2));
    const enemyUnit = addUnit(s, 'spearman', at(2, 2), { owner: 1 });
    const code = (unit: number, b: number) => {
      const r = attack(s, unit, b);
      return r.ok ? 'ok' : r.error.code;
    };
    expect(code(u, own)).toBe('notEnemy');
    expect(code(u, cityId)).toBe('notEnemy');
    expect(code(u, 9999)).toBe('notEnemy');
    expect(code(far, plainsTower)).toBe('notInRange');
    // Not from the tower's own tile (a unit may stand on buildings).
    const onTower = addUnit(s, 'spearman', s.buildings.find((b) => b.id === plainsTower)!.hex);
    expect(code(onTower, plainsTower)).toBe('notInRange');
    expect(towerTargets(s, onTower).map((b) => b.id)).not.toContain(plainsTower);
    expect(code(enemyUnit, plainsTower)).toBe('notOwnUnit');
    s.units.find((x) => x.id === u)!.aboard = 123;
    expect(code(u, plainsTower)).toBe('passengerCannotAct');
  });
});

describe('tower repair', () => {
  it('repairs 2 per owner turn, capped; hp is removed at full health', () => {
    const { s, plainsTower } = world();
    // Two players: ending the human's turn passes to player 1, then back.
    s.buildings.find((b) => b.id === plainsTower)!.hp = 5;
    const t = (x: GameState) => x.buildings.find((b) => b.id === plainsTower)!;
    // Start of player 1's turn: +2.
    let cur = endTurn(s);
    expect(cur.currentPlayer).toBe(1);
    expect(t(cur).hp).toBe(7);
    // The human's turn does not repair the enemy tower.
    cur = endTurn(cur);
    expect(cur.currentPlayer).toBe(0);
    expect(t(cur).hp).toBe(7);
    cur = endTurn(endTurn(cur));
    expect(t(cur).hp).toBe(9);
    cur = endTurn(endTurn(cur));
    expect(t(cur).hp).toBeUndefined();
    expect(towerHp(t(cur))).toBe(militaryConfig.defense.towerHp);
  });
});

describe('capture', () => {
  it('a captured city keeps its towers damaged (no free full repair)', () => {
    const { s, cityId, plainsTower } = world();
    s.buildings.find((b) => b.id === plainsTower)!.hp = 2;
    const u = addUnit(s, 'spearman', at(5, 0));
    s.units.find((x) => x.id === u)!.capturing = cityId;
    // The capture happens at the start of the human's next turn.
    const after = endTurn(endTurn(s));
    const tower = after.buildings.find((b) => b.id === plainsTower)!;
    expect(tower.owner).toBe(0);
    // Not reset to full: 2 + 2 (old owner's turn) + 2 (new owner repairs right after the capture).
    expect(tower.hp).toBe(6);
  });
});
