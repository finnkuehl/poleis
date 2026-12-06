import { describe, expect, it } from 'vitest';
import { endTurn } from '../core/turn';
import { createGameState } from '../core/state';
import { tileIndex } from '../core/map';
import { range } from '../core/hex';
import {
  browserStorage,
  deleteSave,
  hasAutosave,
  listSaves,
  loadGame,
  migrateEnvelope,
  saveGame,
  SAVE_VERSION,
  type KeyValueStorage,
} from './index';

function fakeStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const state = createGameState('save-test', { settings: { aiCount: 2 } });
const t1 = new Date('2026-01-01T10:00:00Z');

describe('save/load', () => {
  it('round trips a real game state', () => {
    const s = fakeStorage();
    expect(saveGame(s, 'auto', state, t1)).toEqual({ ok: true });
    const res = loadGame(s, 'auto');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.state).toEqual(state);
  });

  it('keeps autosave and slots independent, and lists them in order', () => {
    const s = fakeStorage();
    const later = { ...state, turn: 7 };
    saveGame(s, 2, later, t1);
    saveGame(s, 'auto', state, t1);
    expect(hasAutosave(s)).toBe(true);
    const list = listSaves(s);
    expect(list.map((e) => e.slot)).toEqual(['auto', 2]);
    expect(list[0].summary).toMatchObject({ turn: 1, aiCount: 2, seedText: 'save-test' });
    expect(list[1].summary.turn).toBe(7);
    expect(list[1].savedAt).toBe(t1.toISOString());
    deleteSave(s, 'auto');
    expect(hasAutosave(s)).toBe(false);
    expect(loadGame(s, 2).ok).toBe(true);
  });

  it('reports missing, corrupt and too new saves', () => {
    const s = fakeStorage();
    expect(loadGame(s, 1)).toEqual({ ok: false, error: 'missing' });
    s.setItem('poleis.save.slot1', '{not json');
    expect(loadGame(s, 1)).toEqual({ ok: false, error: 'corrupt' });
    s.setItem('poleis.save.slot1', JSON.stringify({ format: 'other', version: 1 }));
    expect(loadGame(s, 1)).toEqual({ ok: false, error: 'corrupt' });
    s.setItem(
      'poleis.save.slot1',
      JSON.stringify({ format: 'poleis-save', version: SAVE_VERSION, state: { players: 1 } }),
    );
    expect(loadGame(s, 1)).toEqual({ ok: false, error: 'corrupt' });
    s.setItem(
      'poleis.save.slot1',
      JSON.stringify({ format: 'poleis-save', version: SAVE_VERSION + 1 }),
    );
    expect(loadGame(s, 1)).toEqual({ ok: false, error: 'tooNew' });
    expect(listSaves(s)).toEqual([]);
  });

  it('maps storage errors to error codes', () => {
    const full: KeyValueStorage = {
      getItem: () => null,
      setItem: () => {
        const e = new Error('full');
        e.name = 'QuotaExceededError';
        throw e;
      },
      removeItem: () => {},
    };
    expect(saveGame(full, 1, state)).toEqual({ ok: false, error: 'storageFull' });
    const broken: KeyValueStorage = {
      ...full,
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(saveGame(broken, 1, state)).toEqual({ ok: false, error: 'unavailable' });
  });

  it('runs the migration chain step by step', () => {
    const s = fakeStorage();
    saveGame(s, 1, state, t1);
    const env = JSON.parse(s.data.get('poleis.save.slot1') as string);
    env.version = 0;
    const res = migrateEnvelope(
      env,
      {
        0: (e) => ({ ...e, summary: { ...(e.summary as object), turn: 99 } }),
      },
      1,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.envelope.version).toBe(1);
      expect(res.envelope.summary.turn).toBe(99);
    }
    // A missing step is a corrupt save.
    expect(migrateEnvelope(env, {}, 1)).toEqual({ ok: false, error: 'corrupt' });
  });

  it('does not throw without localStorage', () => {
    const b = browserStorage();
    expect(() => listSaves(b)).not.toThrow();
    expect(() => deleteSave(b, 1)).not.toThrow();
    expect(loadGame(b, 'auto').ok).toBe(false);
    expect(() => saveGame(b, 1, state)).not.toThrow();
  });
});

describe('migration 1 -> 2', () => {
  it('ends with players without lowPriorityGoods', () => {
    const old = structuredClone(state) as unknown as Record<string, unknown>;
    for (const p of old.players as Record<string, unknown>[]) delete p.lowPriorityGoods;
    const res = migrateEnvelope({
      format: 'poleis-save',
      version: 1,
      savedAt: t1.toISOString(),
      summary: { turn: 1 },
      state: old,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.envelope.version).toBe(SAVE_VERSION);
      expect(res.envelope.state.players.every((p) => !('lowPriorityGoods' in p))).toBe(true);
    }
  });
});

describe('migration 2 -> 3', () => {
  it('a version 2 save loads: units get aboard = null', () => {
    const old = structuredClone(state) as unknown as Record<string, unknown>;
    old.units = [
      { id: 90, type: 'scout', owner: 0, hex: { q: 1, r: 1 }, hp: 5, movesLeft: 3 },
      { id: 91, type: 'settler', owner: 0, hex: { q: 2, r: 1 }, hp: 5, movesLeft: 1 },
    ];
    const s = fakeStorage();
    s.setItem(
      'poleis.save.auto',
      JSON.stringify({
        format: 'poleis-save',
        version: 2,
        savedAt: t1.toISOString(),
        summary: { turn: 1 },
        state: old,
      }),
    );
    const res = loadGame(s, 'auto');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(SAVE_VERSION).toBe(7);
      expect(res.state.units).toHaveLength(2);
      expect(res.state.units.every((u) => u.aboard === null)).toBe(true);
    }
  });
});

describe('migration 3 -> 4', () => {
  it('turns bread into grain and bakeries into farms, and the game still runs', () => {
    const old = structuredClone(state) as unknown as Record<string, unknown>;
    const players = old.players as Record<string, unknown>[];
    const goods = players[0].goods as Record<string, number>;
    goods.bread = 7;
    goods.grain = 3;
    players[0].lowPriorityGoods = ['bread', 'wood'];
    const buildings = old.buildings as Record<string, unknown>[];
    buildings.push({ id: 900, type: 'bakery', owner: 0, hex: { q: 2, r: 2 }, paused: true });
    old.lastReport = { delta: { bread: 2 } };
    (old.cities as Record<string, unknown>[]).forEach((c) => {
      c.supplyStreak = 2;
      delete c.nameIndex;
    });
    const s = fakeStorage();
    s.setItem(
      'poleis.save.auto',
      JSON.stringify({
        format: 'poleis-save',
        version: 3,
        savedAt: t1.toISOString(),
        summary: { turn: 1 },
        state: old,
      }),
    );
    const res = loadGame(s, 'auto');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const p = res.state.players[0];
    expect(p.goods.grain).toBe(10);
    expect('bread' in p.goods).toBe(false);
    expect('lowPriorityGoods' in p).toBe(false);
    expect(res.state.buildings.find((b) => b.id === 900)).toMatchObject({
      type: 'farm',
      owner: 0,
      hex: { q: 2, r: 2 },
      paused: true,
    });
    expect(res.state.lastReport).toBeNull();
    expect(res.state.cities.every((c) => !('supplyStreak' in c))).toBe(true);
    // Cities get their list position as name index.
    expect(res.state.cities.map((c) => c.nameIndex)).toEqual(res.state.cities.map((_, i) => i));
    expect(() => endTurn(res.state)).not.toThrow();
  });
});

describe('migration 4 -> 5', () => {
  it('a version 4 save loads and drops lowPriorityGoods', () => {
    const old = structuredClone(state) as unknown as Record<string, unknown>;
    for (const p of old.players as Record<string, unknown>[]) p.lowPriorityGoods = ['wood'];
    const s = fakeStorage();
    s.setItem(
      'poleis.save.auto',
      JSON.stringify({
        format: 'poleis-save',
        version: 4,
        savedAt: t1.toISOString(),
        summary: { turn: 1 },
        state: old,
      }),
    );
    const res = loadGame(s, 'auto');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.state.players.every((p) => !('lowPriorityGoods' in p))).toBe(true);
    }
  });
});

describe('migration 5 -> 6', () => {
  it('grows the land of Polis cities and leaves Settlements alone', () => {
    const old = structuredClone(state);
    const city = old.cities[0];
    const second = { ...city, id: 9999, center: { q: 20, r: 20 }, level: 'settlement' as const };
    old.cities.push(second);
    city.level = 'polis';
    const s = fakeStorage();
    s.setItem(
      'poleis.save.auto',
      JSON.stringify({
        format: 'poleis-save',
        version: 5,
        savedAt: t1.toISOString(),
        summary: { turn: 1 },
        state: old,
      }),
    );
    const res = loadGame(s, 'auto');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const st = res.state;
    const free = (h: { q: number; r: number }) => {
      const i = tileIndex(st.map, h);
      return i >= 0 && old.territory[i] === -1;
    };
    const gained = range(city.center, 3).filter(free);
    expect(gained.length).toBeGreaterThan(0);
    for (const h of gained) {
      const i = tileIndex(st.map, h);
      expect(st.territory[i]).toBe(city.owner);
      expect(st.tileCity[i]).toBe(city.id);
    }
    // Nothing outside radius 3 of the Polis changed, so the Settlement gained nothing.
    expect(st.territory.filter((o) => o !== -1).length).toBe(
      old.territory.filter((o) => o !== -1).length + gained.length,
    );
  });

  it('marks the new land of a Metropolis as explored', () => {
    const old = structuredClone(state);
    const city = old.cities[0];
    city.level = 'metropolis';
    old.players[0].explored = old.players[0].explored.map(() => false);
    const s = fakeStorage();
    s.setItem(
      'poleis.save.auto',
      JSON.stringify({
        format: 'poleis-save',
        version: 5,
        savedAt: t1.toISOString(),
        summary: { turn: 1 },
        state: old,
      }),
    );
    const res = loadGame(s, 'auto');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const ring = range(city.center, 4).filter((h) => tileIndex(res.state.map, h) >= 0);
    for (const h of ring) {
      const i = tileIndex(res.state.map, h);
      if (res.state.tileCity[i] === city.id) expect(res.state.players[0].explored[i]).toBe(true);
    }
  });
});

describe('hot-seat saves', () => {
  it('migrates a version 6 save: humans from the old keys, news cursors added', () => {
    const old = structuredClone(state) as unknown as Record<string, unknown>;
    const settings = old.settings as Record<string, unknown>;
    delete settings.humans;
    settings.playerName = 'Ilios';
    settings.playerColor = 2;
    for (const p of old.players as Record<string, unknown>[]) delete p.eventsSeen;
    const s = fakeStorage();
    s.setItem(
      'poleis.save.auto',
      JSON.stringify({
        format: 'poleis-save',
        version: 6,
        savedAt: t1.toISOString(),
        summary: { turn: 1 },
        state: old,
      }),
    );
    const res = loadGame(s, 'auto');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.settings.humans).toEqual([{ name: 'Ilios', color: 2 }]);
    expect('playerName' in res.state.settings).toBe(false);
    expect('playerColor' in res.state.settings).toBe(false);
    expect(res.state.players.every((p) => p.eventsSeen === 0)).toBe(true);
  });

  it('round-trips a 2-human game; the summary joins the names', () => {
    const g = createGameState('rt', {
      settings: {
        aiCount: 1,
        humans: [
          { name: 'Ada', color: 1 },
          { name: '', color: 3 },
        ],
      },
    });
    const s = fakeStorage();
    expect(saveGame(s, 1, g, t1).ok).toBe(true);
    const res = loadGame(s, 1);
    expect(res.ok && res.state).toEqual(g);
    expect(listSaves(s)[0].summary.playerName).toBe('Ada & Player 2');
  });
});
