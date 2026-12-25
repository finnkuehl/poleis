// News about other civilizations for the turn summary (pure, no DOM).
import { newsOf, type GameEvent, type GameState, type PlayerId } from '../core/state';
import type { UnitId } from '../data';
import { en } from '../i18n/en';
import { cityName } from '../i18n/cityNames';
import { fill, formatList } from '../i18n/format';
import { civName } from './scoreText';
import { summaryLine, type SummaryLine } from './turnSummary';

function cityNameOf(state: GameState, cityId: number): string {
  const city = state.cities.find((c) => c.id === cityId);
  return city ? cityName(city.nameIndex) : en.cityPanel.fallbackName;
}

function eventToLines(state: GameState, viewer: PlayerId, e: GameEvent): SummaryLine[] {
  switch (e.type) {
    case 'attack': {
      // The viewer's own attacks are their own action: no news.
      if (e.attacker === viewer) return [];
      const civ = civName(state, e.attacker);
      const unit = en.units[e.attackerUnit].toLowerCase();
      if (e.defender === viewer) {
        const own = en.units[e.defenderUnit].toLowerCase();
        return [
          summaryLine(
            'attack',
            e.defenderKilled
              ? fill(en.events.attackedYouLost, { civ, unit, own })
              : fill(en.events.attackedYou, { civ, unit, own, damage: e.damage }),
          ),
        ];
      }
      const values = {
        civ,
        unit,
        other: civName(state, e.defender),
        otherUnit: en.units[e.defenderUnit].toLowerCase(),
      };
      return [
        summaryLine(
          'rival',
          fill(e.defenderKilled ? en.events.attackedOtherLost : en.events.attackedOther, values),
        ),
      ];
    }
    case 'towerAttack': {
      // The viewer's own attacks are their own action: no news.
      if (e.attacker === viewer) return [];
      const civ = civName(state, e.attacker);
      const unit = en.units[e.attackerUnit].toLowerCase();
      if (e.defender === viewer) {
        return [
          summaryLine(
            'attack',
            e.destroyed
              ? fill(en.events.towerDestroyedYou, { civ, unit })
              : fill(en.events.towerAttackedYou, { civ, unit, damage: e.damage }),
          ),
        ];
      }
      const other = civName(state, e.defender);
      return [
        summaryLine(
          'rival',
          fill(e.destroyed ? en.events.towerDestroyedOther : en.events.towerAttackedOther, {
            civ,
            unit,
            other,
          }),
        ),
      ];
    }
    case 'defenseShot': {
      const unit = en.units[e.unit].toLowerCase();
      if (e.victim === viewer) {
        const civ = civName(state, e.shooter);
        const source = e.source === 'city' ? en.events.sourceCity : en.events.sourceTower;
        return [
          summaryLine(
            'attack',
            e.killed
              ? fill(en.events.shotKilledYou, { civ, source, unit })
              : fill(en.events.shotAtYou, { civ, source, unit, damage: e.damage }),
          ),
        ];
      }
      if (e.shooter === viewer) {
        const source = e.source === 'city' ? en.events.sourceCity : en.events.sourceTower;
        return [
          summaryLine(
            'own',
            e.killed
              ? fill(en.events.shotKilledEnemy, { source, unit })
              : fill(en.events.shotAtEnemy, { source, unit, damage: e.damage }),
          ),
        ];
      }
      const values = { civ: civName(state, e.shooter), other: civName(state, e.victim), unit };
      return [
        summaryLine(
          'rival',
          fill(e.killed ? en.events.shotOtherKilled : en.events.shotOther, values),
        ),
      ];
    }
    case 'cityCaptured':
      if (e.from === viewer) {
        return [
          summaryLine(
            'threat',
            fill(en.events.cityLost, {
              civ: civName(state, e.by),
              city: cityNameOf(state, e.cityId),
            }),
          ),
        ];
      }
      // Capturing a city is already in the turn summary ("You captured a city!").
      if (e.by === viewer) return [];
      return [
        summaryLine(
          'rival',
          fill(en.events.cityTakenOther, {
            civ: civName(state, e.by),
            city: cityNameOf(state, e.cityId),
            other: civName(state, e.from),
          }),
        ),
      ];
    case 'cityFounded':
      return e.by === viewer
        ? []
        : [
            summaryLine(
              'rival',
              fill(en.events.cityFounded, {
                civ: civName(state, e.by),
                city: cityNameOf(state, e.cityId),
              }),
            ),
          ];
    case 'eliminated':
      // Your own defeat has its own screen.
      return e.player === viewer
        ? []
        : [summaryLine('rival', fill(en.events.eliminated, { civ: civName(state, e.player) }))];
    case 'wonderStarted':
    case 'wonderCompleted': {
      if (e.player === viewer) return [];
      const started = e.type === 'wonderStarted';
      return [
        summaryLine(
          started ? 'rival' : 'threat',
          fill(started ? en.events.wonderStarted : en.events.wonderCompleted, {
            civ: civName(state, e.player),
          }),
        ),
      ];
    }
  }
}

type FightEvent = Extract<GameEvent, { type: 'attack' | 'towerAttack' | 'defenseShot' }>;
type OwnSuccess = { killed: boolean; event: FightEvent };

function isFight(e: GameEvent): e is FightEvent {
  return e.type === 'attack' || e.type === 'towerAttack' || e.type === 'defenseShot';
}

/** Who attacked (or shot) whom. */
function sides(e: FightEvent): [PlayerId, PlayerId] {
  return e.type === 'defenseShot' ? [e.shooter, e.victim] : [e.attacker, e.defender];
}

function addTo<K, V>(groups: Map<K, V[]>, key: K, value: V): void {
  const list = groups.get(key);
  if (list) list.push(value);
  else groups.set(key, [value]);
}

/** "Sparta attacked: you lost 1 hoplite, 3 more hits" (several attacks on the viewer). */
function attackedLine(
  state: GameState,
  attacker: PlayerId,
  events: readonly FightEvent[],
): SummaryLine {
  const lost = new Map<UnitId, number>();
  let hits = 0;
  const destroyed = new Set<string>();
  const hitTowers = new Set<string>();
  for (const e of events) {
    if (e.type === 'towerAttack') {
      (e.destroyed ? destroyed : hitTowers).add(`${e.hex.q},${e.hex.r}`);
      continue;
    }
    const killed = e.type === 'attack' ? e.defenderKilled : e.killed;
    const unit = e.type === 'attack' ? e.defenderUnit : e.unit;
    if (killed) lost.set(unit, (lost.get(unit) ?? 0) + 1);
    else hits += 1;
  }
  for (const tower of destroyed) hitTowers.delete(tower);

  const t = en.events.combined;
  const parts: string[] = [];
  if (lost.size > 0) {
    const units = [...lost].map(
      ([type, n]) => `${n} ${(n === 1 ? en.units : en.unitsPlural)[type].toLowerCase()}`,
    );
    parts.push(fill(t.lost, { units: formatList(units) }));
  }
  if (destroyed.size > 0) {
    const forms = destroyed.size === 1 ? t.towerDestroyedOne : t.towerDestroyedMany;
    parts.push(fill(forms, { n: destroyed.size }));
  }
  if (hits > 0) {
    const forms =
      lost.size > 0
        ? { one: t.moreHitsOne, many: t.moreHitsMany }
        : { one: t.hitsOne, many: t.hitsMany };
    parts.push(fill(hits === 1 ? forms.one : forms.many, { n: hits }));
  }
  if (hitTowers.size > 0) parts.push(t.towerHit);
  const text = fill(t.attacked, { civ: civName(state, attacker), what: parts.join(', ') });
  return summaryLine('attack', text);
}

/**
 * One entry per enemy: city and tower may shoot the same unit. Its tile tells them apart, since
 * all own shots fall at the start of the turn before anybody moves. A killed unit does not count
 * as hit too. An attacker that fell in a counterattack is always an enemy of its own.
 */
function enemiesOf(successes: readonly OwnSuccess[]): { killed: boolean }[] {
  const shot = new Map<string, boolean>();
  const others: { killed: boolean }[] = [];
  for (const { event, killed } of successes) {
    if (event.type !== 'defenseShot') {
      others.push({ killed });
      continue;
    }
    const key = `${event.hex.q},${event.hex.r}`;
    shot.set(key, killed || shot.get(key) === true);
  }
  return [...others, ...[...shot.values()].map((killed) => ({ killed }))];
}

/** "Your defense killed 2 enemies and hit 3" / the sentence of the one event. */
function successLines(
  state: GameState,
  viewer: PlayerId,
  successes: readonly OwnSuccess[],
): SummaryLine[] {
  if (successes.length === 0) return [];
  if (successes.length === 1) {
    const e = successes[0].event;
    if (e.type !== 'attack') return eventToLines(state, viewer, e);
    const values = {
      own: en.units[e.defenderUnit].toLowerCase(),
      unit: en.units[e.attackerUnit].toLowerCase(),
    };
    return [summaryLine('own', fill(en.events.attackerFell, values))];
  }
  const t = en.events.combined;
  const beaten = enemiesOf(successes);
  const killed = beaten.filter((s) => s.killed).length;
  const hit = beaten.length - killed;
  const enemies = (n: number): string =>
    `${n} ${n === 1 ? en.events.combined.enemyOne : en.events.combined.enemyMany}`;
  const text =
    hit === 0
      ? fill(t.defenseKilled, { enemies: enemies(killed) })
      : killed === 0
        ? fill(t.defenseHit, { enemies: enemies(hit) })
        : fill(t.defenseBoth, { enemies: enemies(killed), n: hit });
  return [summaryLine('own', text)];
}

/**
 * Lines for the events the viewer saw (`seenBy`). Equal things become one line: all attacks of
 * one rival, the viewer's own successes in defense, and fights between the same two rivals.
 * A single event keeps its own sentence.
 */
export function eventLines(state: GameState, viewer: PlayerId): SummaryLine[] {
  const lines: SummaryLine[] = [];
  const attacks = new Map<PlayerId, FightEvent[]>();
  const fights = new Map<string, FightEvent[]>();
  const successes: OwnSuccess[] = [];
  for (const e of newsOf(state, viewer)) {
    if (!e.seenBy.includes(viewer)) continue;
    if (!isFight(e)) {
      lines.push(...eventToLines(state, viewer, e));
      continue;
    }
    const [from, to] = sides(e);
    if (to === viewer) {
      addTo(attacks, from, e);
      if (e.type === 'attack' && e.attackerKilled) successes.push({ killed: true, event: e });
    } else if (from === viewer) {
      // The viewer's own attacks are no news, but their city and tower shots are.
      if (e.type === 'defenseShot') successes.push({ killed: e.killed, event: e });
    } else {
      addTo(fights, [from, to].sort().join('-'), e);
    }
  }
  for (const [attacker, events] of attacks) {
    lines.push(
      ...(events.length === 1
        ? eventToLines(state, viewer, events[0])
        : [attackedLine(state, attacker, events)]),
    );
  }
  lines.push(...successLines(state, viewer, successes));
  for (const events of fights.values()) {
    if (events.length === 1) {
      lines.push(...eventToLines(state, viewer, events[0]));
      continue;
    }
    const [a, b] = sides(events[0]);
    const values = { civ: civName(state, a), other: civName(state, b) };
    lines.push(summaryLine('rival', fill(en.events.combined.fighting, values)));
  }
  return lines;
}
