import { describe, expect, it } from 'vitest';
import { hexToPixel, offsetToAxial } from '../core/hex';
import { hexSize } from '../render/config';
import { createDirector } from './director';
import { parseScenario, type Scenario } from './scenario';

function scenario(patch: Record<string, unknown> = {}): Scenario {
  const r = parseScenario(
    JSON.stringify({
      format: 'zeitraffer',
      seed: 7,
      kiSpieler: 2,
      kartenGroesse: 'klein',
      runden: [1, 12],
      dauerSek: 1,
      fps: 24,
      ...patch,
    }),
  );
  if (!r.ok) throw new Error(r.error);
  return r.scenario;
}

function runToEnd(s: Scenario) {
  const d = createDirector(s);
  while (!d.done) d.advance();
  return d;
}

describe('director', () => {
  it('is deterministic: same scenario, same hash; other seed, other hash', () => {
    const a = runToEnd(scenario()).hash();
    expect(runToEnd(scenario()).hash()).toBe(a);
    expect(runToEnd(scenario({ seed: 8 })).hash()).not.toBe(a);
  });

  it('plays all requested rounds', () => {
    const d = runToEnd(scenario());
    expect(d.frameCount).toBe(24);
    expect(d.time).toBe(1);
    if (d.state.result === null) expect(d.state.turn).toBe(13);
  });

  it('starts at the first requested round', () => {
    const d = createDirector(scenario({ runden: [5, 8] }));
    expect(d.state.turn).toBe(5);
    while (!d.done) d.advance();
    if (d.state.result === null) expect(d.state.turn).toBe(9);
  });

  it('reports state changes and stops when done', () => {
    const d = createDirector(scenario());
    let changes = 0;
    while (!d.done) if (d.advance()) changes++;
    expect(changes).toBeGreaterThan(0);
    expect(d.advance()).toBe(false);
    expect(d.frameCount).toBe(24);
  });

  it('kartenflug never changes the game state', () => {
    const d = createDirector(scenario({ format: 'kartenflug', runden: undefined }));
    const before = d.hash();
    while (!d.done) expect(d.advance()).toBe(false);
    expect(d.hash()).toBe(before);
  });

  it('the end-state pre-simulation does not change the final hash and is deterministic', () => {
    const plain = runToEnd(scenario()).hash();
    const cam = [
      { t: 0, ziel: 'groessteStadt', zoom: 'fuellend' },
      { t: 1, ziel: 'land', zoom: 2 },
    ];
    const a = runToEnd(scenario({ kamera: cam })).hash();
    expect(a).toBe(plain);
    expect(runToEnd(scenario({ kamera: cam })).hash()).toBe(a);
  });

  it('resolves the new targets from the end state and passes fillZoom on', () => {
    const d = createDirector(scenario({ kamera: [{ t: 0, ziel: 'land', zoom: 'fuellend' }] }));
    expect(d.camera(3).zoom).toBe(3);
    expect(d.camera().zoom).toBe(1);
    const x = d.camera().x;
    expect(Number.isFinite(x)).toBe(true);
    expect(createDirector(scenario({ kamera: [{ t: 0, ziel: 'land', zoom: 1 }] })).camera().x).toBe(
      x,
    );
  });
});

describe('director: moment, events and status', () => {
  const hashes = (s: Scenario): string[] => {
    const d = createDirector(s);
    const out = [d.hash()];
    while (!d.done) {
      d.advance();
      out.push(d.hash());
    }
    return out;
  };
  const moment = (patch: Record<string, unknown> = {}) =>
    scenario({ format: 'moment', runden: [2, 4], dauerSek: 2, ...patch });

  it('moment with "runden" is deterministic and ends where the time lapse ends', () => {
    const a = hashes(moment());
    expect(hashes(moment())).toEqual(a);
    expect(a[a.length - 1]).toBe(runToEnd(scenario({ runden: [2, 4] })).hash());
    const d = createDirector(moment());
    expect(d.roundFrom).toBe(2);
    expect(d.roundTo).toBe(4);
    expect(d.stage()).not.toBeNull();
    while (!d.done) {
      d.advance();
      const round = d.status().runde;
      expect(round).toBeGreaterThanOrEqual(2);
      expect(round).toBeLessThanOrEqual(5);
    }
  });

  it('the time lapse has no stage, a log sorted by round and one status entry per civilization', () => {
    const d = createDirector(scenario({ runden: [1, 6] }));
    expect(d.stage()).toBeNull();
    while (!d.done) d.advance();
    const hash = d.hash();
    const log = d.events();
    expect(d.hash()).toBe(hash);
    for (let i = 1; i < log.length; i++)
      expect(log[i].runde).toBeGreaterThanOrEqual(log[i - 1].runde);
    expect(d.status().zivilisationen).toHaveLength(2);
  });

  it('kartenflug has no events', () => {
    expect(createDirector(scenario({ format: 'kartenflug', runden: undefined })).events()).toEqual(
      [],
    );
  });

  it('moment with "ereignis" resolves the rounds, finds the event and aims the camera at it', () => {
    const log = createDirector(scenario({ seed: 3, runden: [1, 30] })).events();
    const event = log.find((e) => e.art === 'stadtGegruendet') ?? log[0];
    expect(event).toBeDefined();
    const d = createDirector(
      moment({
        seed: 3,
        runden: undefined,
        ereignis: event.id,
        vorlaufRunden: 1,
        kamera: [{ t: 0, ziel: 'ereignis', zoom: 2 }],
      }),
    );
    expect(d.roundFrom).toBe(Math.max(1, event.runde - 1));
    expect(d.roundTo).toBe(event.rundeBis);
    expect(d.events().some((e) => e.id === event.id)).toBe(true);
    const target = hexToPixel(offsetToAxial({ col: event.x, row: event.y }), hexSize);
    expect(d.camera().x).toBeCloseTo(target.x);
    expect(d.camera().y).toBeCloseTo(target.y);
    expect(() => createDirector(moment({ runden: undefined, ereignis: 'r2-kampf-99' }))).toThrow();
  }, 60_000);
});
