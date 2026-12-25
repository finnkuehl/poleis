import { describe, expect, it } from 'vitest';
import {
  captureAttackText,
  captureNotice,
  capturePanelText,
  captureStartText,
  type CaptureThreatInfo,
} from './captureText';

const threat = (over: Partial<CaptureThreatInfo> = {}): CaptureThreatInfo => ({
  civ: 'Sparta',
  city: 'Argos',
  unit: 'spearman',
  reach: 0,
  ...over,
});

describe('captureNotice', () => {
  it.each([
    [0, 'None of your units can reach it this turn.'],
    [1, '1 of your units can reach it.'],
    [3, '3 of your units can reach it.'],
  ])('one city with %i units in reach', (reach, line) => {
    expect(captureNotice([threat({ reach })])).toEqual({
      title: 'Sparta is capturing Argos!',
      lines: ['Defeat the spearman on it this turn, or the city is lost.', line],
      goLabel: 'Go to Argos',
    });
  });

  it('lists several cities, one line each', () => {
    const notice = captureNotice([
      threat({ reach: 1 }),
      threat({ city: 'Delphi', unit: 'hoplite' }),
      threat({ city: 'Thebes', reach: 2 }),
    ]);
    expect(notice).toEqual({
      title: '3 of your cities are being captured',
      lines: [
        'Argos: defeat the spearman this turn – 1 of your units can reach it',
        'Delphi: defeat the hoplite this turn – none of your units can reach it',
        'Thebes: defeat the spearman this turn – 2 of your units can reach it',
      ],
      goLabel: 'Go to Argos',
    });
  });
});

describe('capture texts', () => {
  it('tells the attacker to keep the unit alive', () => {
    expect(captureStartText('Argos', 'hoplite')).toBe(
      'Capturing Argos! Keep your hoplite alive there until your next turn.',
    );
  });
  it('reports the result of an attack on the capturer', () => {
    expect(captureAttackText('Argos', 'spearman', true)).toBe('The capture of Argos is stopped.');
    expect(captureAttackText('Argos', 'spearman', false)).toBe(
      'The spearman is still capturing Argos.',
    );
  });
  it('words the unit panel line for both sides', () => {
    expect(capturePanelText('Argos', true)).toBe(
      'Capturing Argos – it must survive here until your next turn',
    );
    expect(capturePanelText('Argos', false)).toBe(
      'Capturing Argos – defeat it this turn, or the city is lost',
    );
  });
});
