import { describe, expect, it } from 'vitest';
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
