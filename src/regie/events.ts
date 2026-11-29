// Turns the raw game events of a regie game into the event log for the external recorder.
// Pure (no DOM, no Pixi). The German field and kind names are an external interface on purpose.
import { axialToOffset, distance, type Hex } from '../core/hex/coords';
import type { City, GameState, PlayerId } from '../core/state';
import { CIV_IDS } from '../data';
import { cityName } from '../i18n/cityNames';
import { en } from '../i18n/en';
import { fill } from '../i18n/format';
import { regieMessages } from './messages';
import type { RawEvent } from './simulation';

export type EventKind =
  | 'kampf'
  | 'einheitVernichtet'
  | 'schlacht'
  | 'stadtErobert'
  | 'stadtGegruendet'
  | 'stadtAufstieg'
  | 'wachturmZerstoert'
  | 'weltwunderBegonnen'
  | 'weltwunderFertig'
  | 'zivilisationBesiegt';

export interface RegieEvent {
  id: string;
  runde: number;
  rundeBis: number;
  art: EventKind;
  /** Tile column / row. */
  x: number;
  y: number;
  /** Player ids, ascending, no duplicates. */
  zivilisationen: number[];
  staedte: { id: number; name: string }[];
  text: string;
  gewicht: number;
}

/** Fights this many rounds apart (from the first fight) at most can form one battle. */
export const BATTLE_MAX_ROUNDS = 6;

/** Fights within this many tiles of a battle's first fight (or of a city) belong to it. */
const NEAR_DISTANCE = 4;
/** At least this many fights in a cluster make a battle. */
const BATTLE_MIN_FIGHTS = 3;

/** How interesting an event is (0 to 1); the recorder uses it to pick moments. */
const EVENT_WEIGHTS = {
  // Fights
  fightNoKill: 0.2,
  fightKill: 0.55,
  towerHit: 0.2,
  towerDestroyed: 0.6,
  shotNoKill: 0.1,
  shotKill: 0.5,
  // Cities
  cityCaptured: 0.9,
  cityFounded: 0.4,
  cityPolis: 0.5,
  cityMetropolis: 0.65,
  // Wonders and the end of a civilization
  wonderStarted: 0.5,
  wonderCompleted: 0.95,
  eliminated: 1.0,
  // Battle: min(battleMax, battleBase + battlePerFight * fights + battlePerLoss * losses)
  battleBase: 0.4,
  battlePerFight: 0.04,
  battlePerLoss: 0.1,
  battleMax: 0.9,
} as const;

/** Display name of a civilization in regie mode (the human slot is played by the AI). */
export function regieCivName(state: GameState, player: PlayerId): string {
  const p = state.players.find((q) => q.id === player);
  if (!p) return '';
  if (p.civ) return en.civs[p.civ];
  if (p.isHuman) {
    const used = new Set(state.players.map((q) => q.civ));
    const free = CIV_IDS.find((id) => !used.has(id));
    return free ? en.civs[free] : regieMessages.fourthCivName;
  }
  return p.name;
}

function cityNameOf(state: GameState, cityId: number): string {
  const city = state.cities.find((c) => c.id === cityId);
  return city ? cityName(city.nameIndex) : en.cityPanel.fallbackName;
}

function unitName(id: keyof typeof en.units): string {
  return en.units[id].toLowerCase();
}

/** The tile of an event; null for an elimination (it has none of its own). */
// `state` is part of the signature for symmetry with rawEventText.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function rawEventHex(e: RawEvent, _state: GameState): Hex | null {
  return e.type === 'eliminated' ? null : e.hex;
}

/** The one-line English text of a single raw event. */
export function rawEventText(e: RawEvent, state: GameState): string {
  const civ = (p: PlayerId): string => regieCivName(state, p);
  switch (e.type) {
    case 'attack': {
      const values = {
        civ: civ(e.attacker),
        unit: unitName(e.attackerUnit),
        other: civ(e.defender),
        otherUnit: unitName(e.defenderUnit),
      };
      if (e.attackerKilled && !e.defenderKilled) return fill(regieMessages.attackerFell, values);
      return fill(e.defenderKilled ? en.events.attackedOtherLost : en.events.attackedOther, values);
    }
    case 'towerAttack':
      return fill(e.destroyed ? en.events.towerDestroyedOther : en.events.towerAttackedOther, {
        civ: civ(e.attacker),
        unit: unitName(e.attackerUnit),
        other: civ(e.defender),
      });
    case 'defenseShot':
      return fill(e.killed ? en.events.shotOtherKilled : en.events.shotOther, {
        civ: civ(e.shooter),
        other: civ(e.victim),
        unit: unitName(e.unit),
      });
    case 'cityCaptured':
      return fill(en.events.cityTakenOther, {
        civ: civ(e.by),
        city: cityNameOf(state, e.cityId),
        other: civ(e.from),
      });
    case 'cityFounded':
      return fill(en.events.cityFounded, { civ: civ(e.by), city: cityNameOf(state, e.cityId) });
    case 'cityAdvanced':
      return fill(regieMessages.cityAdvanced, {
        civ: civ(e.player),
        city: cityNameOf(state, e.cityId),
        level: en.levels[e.level].toLowerCase(),
      });
    case 'wonderStarted':
      return fill(en.events.wonderStarted, { civ: civ(e.player) });
    case 'wonderCompleted':
      return fill(en.events.wonderCompleted, { civ: civ(e.player) });
    case 'eliminated':
      return fill(en.events.eliminated, { civ: civ(e.player) });
  }
}

/** Intermediate event: the public data plus what the battle grouping needs. */
interface Mapped {
  event: RegieEvent;
  hex: Hex;
  fight: boolean;
  kill: boolean;
}

function uniqueSorted(ids: number[]): number[] {
  return [...new Set(ids)].sort((a, b) => a - b);
}

function nearestCity(state: GameState, at: Hex): { id: number; name: string }[] {
  let best: City | null = null;
  let bestDistance = Infinity;
  for (const city of state.cities) {
    const d = distance(city.center, at);
    if (d > NEAR_DISTANCE) continue;
    if (d < bestDistance || (d === bestDistance && best !== null && city.id < best.id)) {
      best = city;
      bestDistance = d;
    }
  }
  return best ? [{ id: best.id, name: cityName(best.nameIndex) }] : [];
}

function mapEvent(e: RawEvent, index: number, raw: readonly RawEvent[], state: GameState): Mapped {
  const text = rawEventText(e, state);
  const base = (
    art: EventKind,
    gewicht: number,
    hex: Hex,
    players: number[],
    staedte: { id: number; name: string }[],
    fight = false,
    kill = false,
  ): Mapped => {
    const { col, row } = axialToOffset(hex);
    return {
      event: {
        id: '',
        runde: e.turn,
        rundeBis: e.turn,
        art,
        x: col,
        y: row,
        zivilisationen: uniqueSorted(players),
        staedte,
        text,
        gewicht,
      },
      hex,
      fight,
      kill,
    };
  };
  const cityOf = (id: number): { id: number; name: string }[] => [
    { id, name: cityNameOf(state, id) },
  ];
  switch (e.type) {
    case 'attack': {
      const kill = e.defenderKilled || e.attackerKilled;
      return base(
        kill ? 'einheitVernichtet' : 'kampf',
        kill ? EVENT_WEIGHTS.fightKill : EVENT_WEIGHTS.fightNoKill,
        e.hex,
        [e.attacker, e.defender],
        nearestCity(state, e.hex),
        true,
        kill,
      );
    }
    case 'towerAttack':
      return base(
        e.destroyed ? 'wachturmZerstoert' : 'kampf',
        e.destroyed ? EVENT_WEIGHTS.towerDestroyed : EVENT_WEIGHTS.towerHit,
        e.hex,
        [e.attacker, e.defender],
        nearestCity(state, e.hex),
        !e.destroyed,
        false,
      );
    case 'defenseShot':
      return base(
        e.killed ? 'einheitVernichtet' : 'kampf',
        e.killed ? EVENT_WEIGHTS.shotKill : EVENT_WEIGHTS.shotNoKill,
        e.hex,
        [e.shooter, e.victim],
        nearestCity(state, e.hex),
        true,
        e.killed,
      );
    case 'cityCaptured':
      return base(
        'stadtErobert',
        EVENT_WEIGHTS.cityCaptured,
        e.hex,
        [e.by, e.from],
        cityOf(e.cityId),
      );
    case 'cityFounded':
      return base('stadtGegruendet', EVENT_WEIGHTS.cityFounded, e.hex, [e.by], cityOf(e.cityId));
    case 'cityAdvanced':
      return base(
        'stadtAufstieg',
        e.level === 'metropolis' ? EVENT_WEIGHTS.cityMetropolis : EVENT_WEIGHTS.cityPolis,
        e.hex,
        [e.player],
        cityOf(e.cityId),
      );
    case 'wonderStarted':
      return base('weltwunderBegonnen', EVENT_WEIGHTS.wonderStarted, e.hex, [e.player], []);
    case 'wonderCompleted':
      return base('weltwunderFertig', EVENT_WEIGHTS.wonderCompleted, e.hex, [e.player], []);
    case 'eliminated': {
      let capture: Extract<RawEvent, { type: 'cityCaptured' }> | null = null;
      for (let i = index - 1; i >= 0; i--) {
        const earlier = raw[i];
        if (earlier.type === 'cityCaptured' && earlier.from === e.player) {
          capture = earlier;
          break;
        }
      }
      if (capture) {
        return base(
          'zivilisationBesiegt',
          EVENT_WEIGHTS.eliminated,
          capture.hex,
          [capture.by, e.player],
          cityOf(capture.cityId),
        );
      }
      const center = {
        col: Math.floor(state.map.width / 2),
        row: Math.floor(state.map.height / 2),
      };
      const m = base(
        'zivilisationBesiegt',
        EVENT_WEIGHTS.eliminated,
        { q: 0, r: 0 },
        [e.player],
        [],
      );
      m.event.x = center.col;
      m.event.y = center.row;
      return m;
    }
  }
}

interface Cluster {
  members: Mapped[];
  firstRound: number;
  lastRound: number;
}

function joinedNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function battleOf(cluster: Cluster, state: GameState): Mapped {
  const first = cluster.members[0];
  const fights = cluster.members.length;
  const losses = cluster.members.filter((m) => m.kill).length;
  const players = uniqueSorted(cluster.members.flatMap((m) => m.event.zivilisationen));
  const staedte = nearestCity(state, first.hex);
  const near = staedte.length > 0 ? fill(regieMessages.battleNear, { city: staedte[0].name }) : '';
  return {
    hex: first.hex,
    fight: false,
    kill: false,
    event: {
      id: '',
      runde: cluster.firstRound,
      rundeBis: cluster.lastRound,
      art: 'schlacht',
      x: first.event.x,
      y: first.event.y,
      zivilisationen: players,
      staedte,
      text: fill(regieMessages.battle, {
        civs: joinedNames(players.map((p) => regieCivName(state, p))),
        near,
        fights,
        losses:
          losses === 1
            ? regieMessages.battleLossOne
            : fill(regieMessages.battleLossMany, { n: losses }),
      }),
      gewicht: Math.min(
        EVENT_WEIGHTS.battleMax,
        EVENT_WEIGHTS.battleBase +
          EVENT_WEIGHTS.battlePerFight * fights +
          EVENT_WEIGHTS.battlePerLoss * losses,
      ),
    },
  };
}

/** Maps raw events to the event log: texts, positions, weights, battles, ids. */
export function buildEventLog(raw: readonly RawEvent[], state: GameState): RegieEvent[] {
  const mapped = raw.map((e, i) => mapEvent(e, i, raw, state));

  // Group fights into clusters (battles).
  const clusters: Cluster[] = [];
  const clusterOf = new Map<Mapped, Cluster>();
  for (const m of mapped) {
    if (!m.fight) continue;
    const round = m.event.runde;
    let cluster = clusters.find(
      (c) =>
        distance(m.hex, c.members[0].hex) <= NEAR_DISTANCE &&
        round - c.lastRound <= 1 &&
        round - c.firstRound < BATTLE_MAX_ROUNDS,
    );
    if (!cluster) {
      cluster = { members: [], firstRound: round, lastRound: round };
      clusters.push(cluster);
    }
    cluster.members.push(m);
    cluster.lastRound = Math.max(cluster.lastRound, round);
    clusterOf.set(m, cluster);
  }

  const out: Mapped[] = [];
  for (const m of mapped) {
    const cluster = clusterOf.get(m);
    if (!cluster || cluster.members.length < BATTLE_MIN_FIGHTS) {
      out.push(m);
    } else if (cluster.members[0] === m) {
      out.push(battleOf(cluster, state));
    }
  }

  const events = out
    .map((m) => ({ ...m.event, gewicht: Math.round(m.event.gewicht * 100) / 100 }))
    .sort((a, b) => a.runde - b.runde);
  const counters = new Map<string, number>();
  for (const e of events) {
    const key = `${e.runde}-${e.art}`;
    const n = (counters.get(key) ?? 0) + 1;
    counters.set(key, n);
    e.id = `r${e.runde}-${e.art}-${n}`;
  }
  return events;
}
