// Format "moment" (pure): plays a few rounds and STAGES the AI moves as short beats
// (gliding units, highlighted attacks, fading kills, flashing captures).
// No DOM, no Pixi; everything is a function of the frame number.
import { takeAiTurn } from '../ai';
import { applyAction, type Action } from '../core/actions';
import { axialToOffset, distance, hexEquals, hexToPixel, type Hex } from '../core/hex';
import { hexAtIndex } from '../core/map';
import type { GameState, PlayerId } from '../core/state';
import { en } from '../i18n/en';
import { fill } from '../i18n/format';
import { hexSize } from '../render/config';
import { playerColorOf } from '../render/playerColor';
import { rawEventText } from './events';
import { regieMessages } from './messages';
import type { RegieScene } from './status';
import { stateHash, type RawEvent } from './simulation';

// ---------------------------------------------------------------------------------------------
// Trace: the AI turns, split into single actions
// ---------------------------------------------------------------------------------------------

export interface Substep {
  player: PlayerId;
  /** The applied AI action; null = the end of the turn. */
  action: Action | null;
  before: GameState;
  after: GameState;
  /** Raw events of this substep (incl. 'cityAdvanced' for an advanceCity action). */
  events: RawEvent[];
}

/** True while `state` has not reached the start of round `turn` (slot 0). */
function isBeforeRound(state: GameState, turn: number): boolean {
  return state.turn < turn;
}

/** 'cityAdvanced' events for the cities whose level differs between the two states. */
function advancedEvents(before: GameState, after: GameState): RawEvent[] {
  const events: RawEvent[] = [];
  for (const city of after.cities) {
    const old = before.cities.find((c) => c.id === city.id);
    if (old && old.level !== city.level) {
      events.push({
        type: 'cityAdvanced',
        turn: before.turn,
        player: city.owner,
        cityId: city.id,
        hex: city.center,
        level: city.level,
      });
    }
  }
  return events;
}

/** Plays whole civilization turns from `start` until round `roundTo` is over (or the game ends). */
export function traceRounds(
  start: GameState,
  roundTo: number,
): { turns: Substep[][]; end: GameState } {
  let state = start;
  const turns: Substep[][] = [];
  // Same loop and stop conditions as advanceTo(start, { turn: roundTo + 1, slot: 0 })
  while (state.result === null && isBeforeRound(state, roundTo + 1)) {
    const player = state.currentPlayer;
    const actions: Action[] = [];
    const played = takeAiTurn(state, player, {
      onAction: (candidate) => {
        if (candidate.action) actions.push(candidate.action);
      },
    });
    const ended = applyAction(played, { type: 'endTurn' });
    if (!ended.ok) break;

    const substeps: Substep[] = [];
    let current = state;
    for (const action of actions) {
      const result = applyAction(current, action);
      if (!result.ok) throw new Error(regieMessages.traceMismatch);
      substeps.push({
        player,
        action,
        before: current,
        after: result.state,
        events: [
          ...result.state.events.slice(current.events.length),
          ...advancedEvents(current, result.state),
        ],
      });
      current = result.state;
    }
    if (stateHash(current) !== stateHash(played)) throw new Error(regieMessages.traceMismatch);

    const wasHuman = state.players.find((p) => p.id === player)?.isHuman ?? false;
    substeps.push({
      player,
      action: null,
      before: played,
      after: ended.state,
      events: wasHuman ? [...ended.state.events] : ended.state.events.slice(played.events.length),
    });
    turns.push(substeps);

    const stuck = ended.state.turn === state.turn && ended.state.currentPlayer === player;
    state = ended.state;
    if (stuck) break;
  }
  return { turns, end: state };
}

/**
 * The raw events of one traced turn in the order `playTurn` reports them (city level-ups
 * after the other actions, by city id), so the event log is the same as without tracing.
 */
export function turnRawEvents(turn: readonly Substep[]): RawEvent[] {
  const actionEvents: RawEvent[] = [];
  const advanced: RawEvent[] = [];
  const endEvents: RawEvent[] = [];
  for (const step of turn) {
    const target = step.action === null ? endEvents : actionEvents;
    for (const e of step.events) (e.type === 'cityAdvanced' ? advanced : target).push(e);
  }
  advanced.sort((a, b) =>
    a.type === 'cityAdvanced' && b.type === 'cityAdvanced' ? a.cityId - b.cityId : 0,
  );
  return [...actionEvents, ...advanced, ...endEvents];
}

// ---------------------------------------------------------------------------------------------
// Beats
// ---------------------------------------------------------------------------------------------

export type BeatKind = 'attack' | 'capture' | 'move' | 'spot' | 'rest';

export interface Strike {
  /** Tile of the attacker (unit, city or tower); null if unknown. */
  from: Hex | null;
  /** Unit that lunges toward the target; null for city/tower shots. */
  attackerUnit: number | null;
  target: Hex;
  /** Label on the target, e.g. "−3" or "−3 ☠". */
  label: string;
  /** Label on the attacker (counter damage, e.g. "−2" / "−2 ☠"); null if none. */
  counterLabel: string | null;
}

export interface Beat {
  kind: BeatKind;
  weight: number;
  /** State drawn during the whole beat. */
  state: GameState;
  /** Units drawn gliding from `from` to `to` over the beat (they stand on `to` in `state`). */
  glides: { unitId: number; from: Hex; to: Hex }[];
  /** Units held on `at` for the whole beat (they stand elsewhere in `state`). */
  holds: { unitId: number; at: Hex }[];
  /** Units that fade out in the second half (present in `state`, gone afterwards). */
  fades: number[];
  strikes: Strike[];
  /** Tiles flashed in a color (capture: the city's land in the new owner's color). */
  flashes: { tiles: Hex[]; color: number }[];
  /** Tiles marked with a pulsing ring. */
  spots: Hex[];
  /** One-line English description for status().szene; '' = none. */
  text: string;
  /** Tile the description refers to; null = none. */
  focus: Hex | null;
}

/** Relative duration of each kind of beat (the clip time is shared out by these weights). */
const BEAT_WEIGHTS: Record<BeatKind, number> = {
  attack: 3,
  capture: 3,
  move: 1.5,
  spot: 1.5,
  rest: 0.5,
};

function makeBeat(kind: BeatKind, state: GameState, patch: Partial<Beat> = {}): Beat {
  return {
    kind,
    weight: BEAT_WEIGHTS[kind],
    state,
    glides: [],
    holds: [],
    fades: [],
    strikes: [],
    flashes: [],
    spots: [],
    text: '',
    focus: null,
    ...patch,
  };
}

interface Moved {
  unitId: number;
  from: Hex;
  to: Hex;
}

/** Units that stand on another tile in `later` than in `earlier` (ships' passengers excluded). */
function movedUnits(earlier: GameState, later: GameState): Moved[] {
  const result: Moved[] = [];
  for (const a of earlier.units) {
    if (a.aboard !== null) continue;
    const b = later.units.find((u) => u.id === a.id);
    if (!b || b.aboard !== null || hexEquals(a.hex, b.hex)) continue;
    result.push({ unitId: a.id, from: a.hex, to: b.hex });
  }
  return result;
}

/** Ids of the units present in `earlier` but gone in `later`. */
function missingUnits(earlier: GameState, later: GameState): number[] {
  return earlier.units.filter((u) => !later.units.some((v) => v.id === u.id)).map((u) => u.id);
}

function damageLabel(n: number, killed: boolean): string {
  return fill(killed ? en.attack.labelKill : en.attack.labelDamage, { n });
}

/** The nearest building of a type of `owner` to `target` (ties: lowest id), or null. */
function nearestBuildingHex(
  state: GameState,
  owner: PlayerId,
  type: 'cityCenter' | 'borderTower',
  target: Hex,
): Hex | null {
  let best: GameState['buildings'][number] | null = null;
  let bestDistance = Infinity;
  for (const b of state.buildings) {
    if (b.owner !== owner || b.type !== type) continue;
    const d = distance(b.hex, target);
    if (d < bestDistance || (d === bestDistance && best !== null && b.id < best.id)) {
      best = b;
      bestDistance = d;
    }
  }
  return best ? best.hex : null;
}

/**
 * Beats of the end of a turn. B = the state before it (after the AI's actions), A = the state
 * after it. Shots hit units still standing in B; captures and moves show A.
 */
function endTurnBeats(step: Substep): Beat[] {
  const { before: b, after: a, events } = step;
  const beats: Beat[] = [];
  const moved = movedUnits(b, a);
  // Units that moved stay where they stood until their own move beat
  const holds = moved.map((m) => ({ unitId: m.unitId, at: m.from }));

  // 1. Defense shots of cities and towers
  const shots = events.filter((e) => e.type === 'defenseShot');
  if (shots.length > 0) {
    const killedHexes = shots.filter((s) => s.killed).map((s) => s.hex);
    const shown = shots.find((s) => s.killed) ?? shots[0];
    beats.push(
      makeBeat('attack', b, {
        strikes: shots.map((s) => ({
          from: nearestBuildingHex(
            a,
            s.shooter,
            s.source === 'city' ? 'cityCenter' : 'borderTower',
            s.hex,
          ),
          attackerUnit: null,
          target: s.hex,
          label: damageLabel(s.damage, s.killed),
          counterLabel: null,
        })),
        fades: b.units
          .filter(
            (u) =>
              !a.units.some((v) => v.id === u.id) && killedHexes.some((h) => hexEquals(h, u.hex)),
          )
          .map((u) => u.id),
        text: rawEventText(shown, b),
        focus: shown.hex,
      }),
    );
  }

  // 2. Captured cities
  const captures = events.filter((e) => e.type === 'cityCaptured');
  if (captures.length > 0) {
    let text = rawEventText(captures[0], a);
    const eliminated = events.find((e) => e.type === 'eliminated');
    if (eliminated) text += ' · ' + rawEventText(eliminated, a);
    beats.push(
      makeBeat('capture', a, {
        holds,
        flashes: captures.map((c) => ({
          tiles: a.tileCity.flatMap((id, i) => (id === c.cityId ? [hexAtIndex(a.map, i)] : [])),
          color: playerColorOf(a, c.by),
        })),
        spots: captures.map((c) => c.hex),
        text,
        focus: captures[0].hex,
      }),
    );
  }

  // 3. Completed wonder
  const wonder = events.find(
    (e): e is Extract<RawEvent, { hex: Hex }> => e.type === 'wonderCompleted',
  );
  if (wonder) {
    beats.push(
      makeBeat('spot', a, {
        holds,
        spots: [wonder.hex],
        text: rawEventText(wonder, a),
        focus: wonder.hex,
      }),
    );
  }

  // 4. Units moved by their orders
  if (moved.length > 0) beats.push(makeBeat('move', a, { glides: moved }));

  // 5. A short pause
  beats.push(makeBeat('rest', a));
  return beats;
}

/** Turns the traced civilization turns into the beats of the clip. */
export function buildBeats(turns: readonly Substep[][]): Beat[] {
  const beats: Beat[] = [];
  for (const turn of turns) {
    let group: Substep[] = [];
    const flush = (): void => {
      if (group.length === 0) return;
      const moved = movedUnits(group[0].before, group[group.length - 1].after);
      if (moved.length > 0) {
        beats.push(makeBeat('move', group[group.length - 1].after, { glides: moved }));
      }
      group = [];
    };
    for (const step of turn) {
      if (step.action === null) {
        flush();
        beats.push(...endTurnBeats(step));
        continue;
      }
      const hit = step.events.find((e) => e.type === 'attack' || e.type === 'towerAttack');
      if (
        hit &&
        (step.action.type === 'attack' || step.action.type === 'attackTower') &&
        (hit.type === 'attack' || hit.type === 'towerAttack')
      ) {
        flush();
        const unitId = step.action.unitId;
        const from = step.before.units.find((u) => u.id === unitId)?.hex ?? null;
        const strike: Strike =
          hit.type === 'attack'
            ? {
                from,
                attackerUnit: unitId,
                target: hit.hex,
                label: damageLabel(hit.damage, hit.defenderKilled),
                counterLabel: hit.counter > 0 ? damageLabel(hit.counter, hit.attackerKilled) : null,
              }
            : {
                from,
                attackerUnit: unitId,
                target: hit.hex,
                label: damageLabel(hit.damage, hit.destroyed),
                counterLabel: null,
              };
        beats.push(
          makeBeat('attack', step.before, {
            strikes: [strike],
            fades: missingUnits(step.before, step.after),
            text: rawEventText(hit, step.after),
            focus: hit.hex,
          }),
        );
        continue;
      }
      group.push(step);
      const marks: Extract<RawEvent, { hex: Hex }>[] = [];
      for (const e of step.events) {
        if (e.type === 'cityFounded' || e.type === 'wonderStarted' || e.type === 'cityAdvanced') {
          marks.push(e);
        }
      }
      if (marks.length > 0) {
        flush();
        for (const e of marks) {
          beats.push(
            makeBeat('spot', step.after, {
              spots: [e.hex],
              text: rawEventText(e, step.after),
              focus: e.hex,
            }),
          );
        }
      }
    }
    flush();
  }
  return beats;
}

// ---------------------------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------------------------

/** Timings inside a beat (u = 0 to 1 = progress through the beat) and the ring colors. */
const STAGE = {
  /** Damage labels appear from this progress on. */
  labelFrom: 0.25,
  /** The attacker lunges toward the target during this part of the beat, then returns. */
  lungeEnd: 0.4,
  /** How far (share of the distance) the attacker lunges. */
  lungeReach: 0.3,
  /** Killed units start fading at this progress. */
  fadeFrom: 0.5,
  /** Opacity of the capture flash at its start. */
  flashAlpha: 0.6,
};
const RING_ATTACKER = 0xffffff;
const RING_TARGET = 0xd43d2a;
const RING_SPOT = 0xffe9a8;

export interface StageFrame {
  state: GameState;
  /** Units drawn away from their tile and/or faded (world pixels of the tile center). */
  units: { id: number; x: number; y: number; alpha: number }[];
  /** Damage labels (red tile + label), as the renderer's attack targets. */
  targets: { hex: Hex; label: string }[];
  /** Tile outlines. */
  rings: { hex: Hex; color: number; alpha: number }[];
  /** Filled tiles. */
  fills: { tiles: Hex[]; color: number; alpha: number }[];
  /** art = beat kind, x/y = offset column/row of the focus. */
  scene: RegieScene | null;
}

const ease = (u: number): number => u * u * (3 - 2 * u);

/** The staging of frame `frame` of `totalFrames`; a pure function of its arguments. */
export function frameAt(
  beats: readonly Beat[],
  endState: GameState,
  frame: number,
  totalFrames: number,
): StageFrame {
  const plain: StageFrame = {
    state: endState,
    units: [],
    targets: [],
    rings: [],
    fills: [],
    scene: null,
  };
  if (frame >= totalFrames || beats.length === 0) return plain;

  const total = beats.reduce((sum, b) => sum + b.weight, 0);
  const p = (frame / totalFrames) * total;
  let start = 0;
  let beat = beats[beats.length - 1];
  for (const b of beats) {
    if (p < start + b.weight) {
      beat = b;
      break;
    }
    start += b.weight;
  }
  const u = Math.min(1, Math.max(0, (p - start) / beat.weight));
  const px = (h: Hex): { x: number; y: number } => hexToPixel(h, hexSize);

  const units = new Map<number, { id: number; x: number; y: number; alpha: number }>();
  const place = (id: number, x: number, y: number, alpha: number): void => {
    units.set(id, { id, x, y, alpha });
  };
  for (const g of beat.glides) {
    const a = px(g.from);
    const b = px(g.to);
    const e = ease(u);
    place(g.unitId, a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e, 1);
  }
  for (const h of beat.holds) {
    const a = px(h.at);
    place(h.unitId, a.x, a.y, 1);
  }

  const targets: StageFrame['targets'] = [];
  const rings: StageFrame['rings'] = [];
  for (const s of beat.strikes) {
    if (u >= STAGE.labelFrom) {
      targets.push({ hex: s.target, label: s.label });
      if (s.from !== null && s.counterLabel !== null) {
        targets.push({ hex: s.from, label: s.counterLabel });
      }
    }
    if (s.from !== null) rings.push({ hex: s.from, color: RING_ATTACKER, alpha: 1 });
    rings.push({ hex: s.target, color: RING_TARGET, alpha: 1 });
    if (s.attackerUnit !== null && s.from !== null) {
      const a = px(s.from);
      const b = px(s.target);
      const k = STAGE.lungeReach * Math.sin(Math.PI * Math.min(1, u / STAGE.lungeEnd));
      place(s.attackerUnit, a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, 1);
    }
  }

  const fadeAlpha = u < STAGE.fadeFrom ? 1 : 1 - (u - STAGE.fadeFrom) / (1 - STAGE.fadeFrom);
  for (const id of beat.fades) {
    const existing = units.get(id);
    if (existing) {
      existing.alpha = fadeAlpha;
      continue;
    }
    const unit = beat.state.units.find((v) => v.id === id);
    if (!unit) continue;
    const a = px(unit.hex);
    place(id, a.x, a.y, fadeAlpha);
  }

  const fills = beat.flashes.map((f) => ({
    tiles: f.tiles,
    color: f.color,
    alpha: STAGE.flashAlpha * (1 - u),
  }));
  for (const hex of beat.spots) rings.push({ hex, color: RING_SPOT, alpha: Math.sin(Math.PI * u) });

  let scene: RegieScene | null = null;
  if (beat.text !== '' && beat.focus !== null) {
    const { col, row } = axialToOffset(beat.focus);
    scene = { art: beat.kind, text: beat.text, x: col, y: row };
  }
  return { state: beat.state, units: [...units.values()], targets, rings, fills, scene };
}
