import { describe, expect, it } from 'vitest';
import { scoreOf } from '../core/rules/score';
import { createGameState } from '../core/state';
import { wonderConfig } from '../data';
import { en } from '../i18n/en';
import {
  civName,
  SCORE_SOURCES,
  scoreBreakdown,
  scoreRows,
  scoreSplits,
  wonderText,
} from './scoreText';

describe('civName', () => {
  it('uses the typed name, trimmed, or the default name for the human', () => {
    expect(
      civName(createGameState('s', { settings: { humans: [{ name: '  Ilios ', color: 0 }] } }), 0),
    ).toBe('Ilios');
    expect(civName(createGameState('s'), 0)).toBe(en.defaultPlayerName);
  });

  it('names an unnamed human "Player N" when several humans play', () => {
    const state = createGameState('s', {
      settings: {
        aiCount: 1,
        humans: [
          { name: '', color: 0 },
          { name: 'Ada', color: 1 },
          { name: ' ', color: 2 },
        ],
      },
    });
    expect(civName(state, 0)).toBe('Player 1');
    expect(civName(state, 1)).toBe('Ada');
    expect(civName(state, 2)).toBe('Player 3');
  });

  it('uses the civilization name for AIs and a fixed name for the test enemy', () => {
    const state = createGameState('s', { settings: { aiCount: 2 } });
    for (const p of state.players.filter((q) => !q.isHuman)) {
      expect(civName(state, p.id)).toBe(en.civs[p.civ ?? 'athens']);
    }
    expect(civName(createGameState('s', { sandbox: true }), 1)).toBe(en.passiveEnemyName);
    expect(civName(state, 99)).toBe('');
  });
});

describe('wonderText', () => {
  it('shows progress, completion or nothing', () => {
    expect(wonderText(null)).toBeNull();
    expect(wonderText(2)).toBe(`Wonder 2 of ${wonderConfig.buildTurns}`);
    expect(wonderText(wonderConfig.buildTurns)).toBe(en.scores.wonderComplete);
  });
});

describe('scoreRows', () => {
  const state = createGameState('rows', {
    settings: { aiCount: 3, humans: [{ name: '', color: 2 }] },
  });

  it('lists every civilization, best first, and marks the viewer', () => {
    const rows = scoreRows(state, 0);
    expect(rows).toHaveLength(4);
    expect(rows.filter((r) => r.isViewer).map((r) => r.player)).toEqual([0]);
    for (let i = 1; i < rows.length; i++)
      expect(rows[i - 1].points).toBeGreaterThanOrEqual(rows[i].points);
    expect(rows.find((r) => r.player === 0)?.color).toBe(2);
    expect(rows.every((r) => !r.out && r.wonder === null)).toBe(true);
  });

  it('marks civilizations that are out of the game and shows wonder progress', () => {
    const s = createGameState('rows', { settings: { aiCount: 1 } });
    s.players[1].alive = false;
    s.buildings.push({
      id: 99,
      type: 'wonder',
      owner: 0,
      hex: { q: 0, r: 0 },
      paused: false,
      progress: 2,
    });
    const rows = scoreRows(s, 0);
    expect(rows.find((r) => r.player === 1)?.out).toBe(true);
    expect(rows.find((r) => r.player === 0)?.wonder).toBe(`Wonder 2 of ${wonderConfig.buildTurns}`);
  });
});

describe('scoreBreakdown', () => {
  it('ends with the total of the viewer', () => {
    const state = createGameState('breakdown');
    const lines = scoreBreakdown(state, 0);
    const total = lines[lines.length - 1];
    expect(total.label).toBe(en.scores.total);
    expect(total.points).toBe(scoreOf(state, 0).total);
    expect(lines.slice(0, -1).reduce((sum, l) => sum + l.points, 0)).toBe(total.points);
  });
});

describe('scoreSplits', () => {
  it('lists every civilization in ranking order with one part per source', () => {
    const state = createGameState('split', { settings: { aiCount: 3 } });
    const splits = scoreSplits(state, 0);
    expect(splits.map((s) => s.player)).toEqual(scoreRows(state, 0).map((r) => r.player));
    for (const split of splits) {
      expect(split.parts.map((p) => p.source)).toEqual([...SCORE_SOURCES]);
      expect(split.parts.reduce((sum, p) => sum + p.points, 0)).toBe(split.total);
      expect(split.total).toBe(scoreOf(state, split.player).total);
    }
    expect(splits.filter((s) => s.isViewer).map((s) => s.player)).toEqual([0]);
  });

  it('gives the leader a full bar and the others their share of it', () => {
    const state = createGameState('split', { settings: { aiCount: 2 } });
    // Extra land for player 1 makes it the clear leader.
    for (let i = 0; i < 12; i++) state.territory[i] = 1;
    const splits = scoreSplits(state, 0);
    expect(splits[0].share).toBe(1);
    for (const split of splits) {
      expect(split.share).toBeCloseTo(split.total / splits[0].total);
      expect(split.share).toBeLessThanOrEqual(1);
    }
  });

  it('labels the parts with the texts of the scores sheet', () => {
    const [first] = scoreSplits(createGameState('split'), 0);
    expect(first.parts.map((p) => p.label)).toEqual([
      en.scores.residents,
      en.scores.buildings,
      en.scores.territory,
      en.scores.levels,
      en.scores.temples,
      en.scores.wonder,
    ]);
  });
});
