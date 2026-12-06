import { describe, expect, it } from 'vitest';
import { scoreOf } from '../core/rules/score';
import { createGameState } from '../core/state';
import { buildStatus } from './status';

describe('buildStatus', () => {
  const state = createGameState('7', { settings: { aiCount: 2, mapSize: 'small' } });
  const status = buildStatus(state);

  it('describes a fresh 3-civ game', () => {
    expect(status.runde).toBe(1);
    expect(status.beendet).toBe(false);
    expect(status.sieger).toBeNull();
    expect(status.szene).toBeNull();
    expect(status.zivilisationen).toHaveLength(3);
    const names = status.zivilisationen.map((c) => c.name);
    expect(new Set(names).size).toBe(3);
    expect(names.every((n) => n.length > 0)).toBe(true);
    for (const civ of status.zivilisationen) {
      expect(civ.farbe).toMatch(/^#[0-9a-f]{6}$/);
      expect(civ.punkte).toBe(scoreOf(state, civ.id).total);
      const own = status.staedte.filter((c) => c.zivilisation === civ.id);
      expect(civ.staedte).toBe(own.length);
      expect(civ.einwohner).toBe(own.reduce((s, c) => s + c.einwohner, 0));
    }
    expect(status.staedte.every((c) => c.stufe === 1)).toBe(true);
  });

  it('passes the scene and survives a JSON round trip', () => {
    const scene = { art: 'kampf', text: 'x', x: 1, y: 2 };
    const s = buildStatus(state, scene);
    expect(s.szene).toEqual(scene);
    expect(s.szene).not.toBe(scene);
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });
});
