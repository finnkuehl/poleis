import { describe, expect, it } from 'vitest';
import { createGameState } from '../core/state';
import { handoverText } from './handoverText';

const humans = [
  { name: 'Ilios', color: 0 },
  { name: '', color: 1 },
];

describe('handoverText', () => {
  it('names the player and shows the turn with the limit when the points victory is on', () => {
    const s = createGameState('h', { settings: { aiCount: 1, humans } });
    s.turn = 5;
    const t = handoverText(s, 0);
    expect(t.title).toBe("Ilios's turn");
    expect(t.turn).toBe(`Turn 5 of ${s.settings.turnLimit}`);
    expect(t.hint).toBe('Pass the device to Ilios. The map stays hidden until you tap Start turn.');
    expect(t.start).toBe('Start turn');
  });

  it('uses "Player N" for an empty name and no limit without the points victory', () => {
    const s = createGameState('h', { settings: { aiCount: 0, humans } });
    s.settings.victory = { ...s.settings.victory, points: false, conquest: true };
    s.turn = 7;
    const t = handoverText(s, 1);
    expect(t.title).toBe("Player 2's turn");
    expect(t.turn).toBe('Turn 7');
  });
});
