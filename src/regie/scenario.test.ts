import { describe, expect, it } from 'vitest';
import { parseScenario } from './scenario';

const valid = {
  format: 'zeitraffer',
  seed: 42,
  kiSpieler: 2,
  kartenGroesse: 'mittel',
  runden: [1, 120],
  dauerSek: 30,
  fps: 60,
  ui: false,
  nebel: false,
  kamera: [
    { t: 0, ziel: 'hauptstadt', zoom: 2.0 },
    { t: 0.7, x: 15, y: 15, zoom: 1.2 },
    { t: 1.0, ziel: 'karte', zoom: 0.6 },
  ],
};

const parse = (o: unknown) => parseScenario(JSON.stringify(o));
const errorOf = (o: unknown): string => {
  const r = parse(o);
  if (r.ok) throw new Error('expected an error');
  return r.error;
};

describe('parseScenario', () => {
  it('accepts the example scenario', () => {
    const r = parse(valid);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.scenario).toMatchObject({
      format: 'zeitraffer',
      seedText: '42',
      civCount: 2,
      mapSize: 'normal',
      roundFrom: 1,
      roundTo: 120,
      totalFrames: 1800,
      ui: false,
      fog: false,
    });
    expect(r.scenario.camera).toHaveLength(3);
    expect(r.scenario.camera[1].target).toEqual({ kind: 'tile', x: 15, y: 15 });
  });

  it('accepts the new ziel values and the zoom "fuellend"', () => {
    const r = parse({
      ...valid,
      kamera: [
        { t: 0, ziel: 'groessteStadt', zoom: 'fuellend' },
        { t: 1, ziel: 'land', zoom: 2 },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.scenario.camera[0]).toEqual({
      t: 0,
      target: { kind: 'place', place: 'groessteStadt' },
      zoom: 'fuellend',
    });
    expect(r.scenario.camera[1].target).toEqual({ kind: 'place', place: 'land' });
  });

  it('fills defaults', () => {
    const r = parse({
      ...valid,
      ui: undefined,
      nebel: undefined,
      kamera: undefined,
      kartenGroesse: 'groß',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.scenario.mapSize).toBe('large');
    expect(r.scenario.ui).toBe(false);
    expect(r.scenario.fog).toBe(false);
    expect(r.scenario.camera).toEqual([
      { t: 0, target: { kind: 'place', place: 'karte' }, zoom: 1 },
    ]);
  });

  it('allows kartenflug without runden', () => {
    expect(parse({ ...valid, runden: undefined, format: 'kartenflug' }).ok).toBe(true);
  });

  it('trims and shortens string seeds', () => {
    const r = parse({ ...valid, seed: `  ${'a'.repeat(100)}` });
    expect(r.ok && r.scenario.seedText.length).toBe(40);
  });

  it('reports missing parameter and invalid JSON', () => {
    expect(parseScenario(null)).toMatchObject({ ok: false });
    expect(parseScenario('{nope')).toMatchObject({ ok: false });
    expect(parseScenario('[1]')).toMatchObject({ ok: false });
  });

  it.each([
    [{ format: 'film' }, 'zeitraffer'],
    [{ seed: Infinity }, '"seed"'],
    [{ seed: '  ' }, '"seed"'],
    [{ kiSpieler: 0 }, '"kiSpieler" must be a whole number from 1 to 4'],
    [{ kiSpieler: 5 }, '"kiSpieler"'],
    [{ kiSpieler: 1.5 }, '"kiSpieler"'],
    [{ kartenGroesse: 'riesig' }, '"kartenGroesse"'],
    [{ runden: [0, 5] }, '"runden"'],
    [{ runden: [5, 4] }, '"runden"'],
    [{ runden: [1, 121] }, '"runden"'],
    [{ runden: [1.5, 3] }, '"runden"'],
    [{ runden: undefined }, '"runden"'],
    [{ dauerSek: 0 }, '"dauerSek"'],
    [{ dauerSek: 601 }, '"dauerSek"'],
    [{ fps: 0 }, '"fps"'],
    [{ fps: 121 }, '"fps"'],
    [{ fps: 2.5 }, '"fps"'],
    [{ dauerSek: 0.01, fps: 1 }, '"dauerSek"'],
    [{ ui: 'ja' }, '"ui"'],
    [{ nebel: 1 }, '"nebel"'],
    [{ kamera: [] }, '"kamera"'],
    [{ kamera: [{ t: 2, ziel: 'karte', zoom: 1 }] }, '"t"'],
    [
      {
        kamera: [
          { t: 0.5, ziel: 'karte', zoom: 1 },
          { t: 0.2, ziel: 'karte', zoom: 1 },
        ],
      },
      '"t"',
    ],
    [{ kamera: [{ t: 0, ziel: 'karte', zoom: 50 }] }, '"zoom"'],
    [{ kamera: [{ t: 0, ziel: 'karte', x: 1, y: 1, zoom: 1 }] }, '"ziel"'],
    [{ kamera: [{ t: 0, zoom: 1 }] }, '"ziel"'],
    [{ kamera: [{ t: 0, x: 3, zoom: 1 }] }, '"x" and "y"'],
    [{ kamera: [{ t: 0, ziel: 'meer', zoom: 1 }] }, '"groessteStadt"'],
    [{ kamera: [{ t: 0, ziel: 'karte', zoom: 'riesig' }] }, '"fuellend"'],
    [{ kamera: [{ t: 0, ziel: 'karte' }] }, '"fuellend"'],
    [{ kamera: [{ t: 0, x: 99, y: 3, zoom: 1 }] }, '"x" and "y"'],
  ])('rejects %j', (patch, text) => {
    expect(errorOf({ ...valid, ...patch })).toContain(text);
  });
});
