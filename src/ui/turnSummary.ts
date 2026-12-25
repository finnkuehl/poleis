// Builds the short message shown at the start of a turn (pure, no DOM).
import type { OrderReport } from '../core/rules/orders';
import type { TurnReport } from '../core/rules/production';
import { gameConfig, militaryConfig, type CityLevel, type UnitId } from '../data';
import { en } from '../i18n/en';
import {
  fill,
  formatCaptured,
  formatList,
  formatResidents,
  formatUnitsLost,
  formatUnitsReady,
} from '../i18n/format';
import { orderOutcomeText } from './unitText';

/**
 * What a line is about, most important first. The order of this list is the order on screen.
 * Everything up to 'stopped' is bad news for the player.
 */
const TOPICS = [
  'threat', // a lost city, a finished rival wonder
  'loss', // lost units
  'attack',
  'hunger',
  'upkeep', // soldiers hungry or not paid
  'stopped', // move orders that were stopped
  'own', // the player's good news
  'rival', // news about rivals
] as const;
export type SummaryTopic = (typeof TOPICS)[number];

export interface SummaryLine {
  text: string;
  /** 'error' = bad news for the player (marked red). */
  kind: 'info' | 'error';
  topic: SummaryTopic;
}

export function summaryLine(topic: SummaryTopic, text: string): SummaryLine {
  const bad = TOPICS.indexOf(topic) <= TOPICS.indexOf('stopped');
  return { text, kind: bad ? 'error' : 'info', topic };
}

/** Extra facts the report does not contain (the caller reads them from the game state). */
export interface SummaryContext {
  /** News from the other players' turns (see eventLines). */
  news?: readonly SummaryLine[];
  /** City id -> level it can advance to now (only cities that just became ready). */
  canAdvance?: Readonly<Record<number, CityLevel>>;
  /** Types of the units that appeared this turn; without it only the count is reported. */
  spawnedUnits?: readonly UnitId[];
  /** City id -> display name; unknown ids fall back to a generic "City". */
  cityNames?: Readonly<Record<number, string>>;
  /** Own units that are capturing a city now (a move order brought them there). */
  capturing?: readonly { unitId: number; unitType: UnitId; city: string }[];
}

/**
 * Sorts by importance and keeps at most `max` lines; the last one then says how many are left
 * out. Bad news is only cut if it does not fit into `max` lines on its own: with exactly `max`
 * bad lines the "+ n more" line comes on top of them.
 */
function sortAndCap(lines: readonly SummaryLine[], max: number): SummaryLine[] {
  const sorted = [...lines].sort((a, b) => TOPICS.indexOf(a.topic) - TOPICS.indexOf(b.topic));
  if (sorted.length <= max) return sorted;
  const bad = sorted.filter((l) => l.kind === 'error').length;
  const keep = bad === max ? max : max - 1;
  const more = fill(en.turnSummary.more, { n: sorted.length - keep });
  return [...sorted.slice(0, keep), summaryLine('rival', more)];
}

function hungerLines(report: TurnReport, nameOf: (id: number) => string): SummaryLine[] {
  const hungry = report.cities.filter((c) => !c.fed);
  if (hungry.length === 0) return [];
  const city = formatList(hungry.map((c) => nameOf(c.cityId)));
  const lost = hungry.reduce(
    (sum, c) => sum + Math.max(0, c.residentsBefore - c.residentsAfter),
    0,
  );
  const text =
    lost > 0
      ? fill(en.turnSummary.hunger, { city, residents: formatResidents(lost) })
      : fill(en.turnSummary.hungerNoLoss, { city });
  return [summaryLine('hunger', text)];
}

function spawnedLines(report: TurnReport, spawned: readonly UnitId[]): SummaryLine[] {
  if (spawned.length === 0) {
    const n = report.units.spawned;
    return n > 0 ? [summaryLine('own', formatUnitsReady(n))] : [];
  }
  if (spawned.length === 1) {
    return [summaryLine('own', fill(en.turnSummary.unitReady, { unit: en.units[spawned[0]] }))];
  }
  const counts = new Map<UnitId, number>();
  for (const type of spawned) counts.set(type, (counts.get(type) ?? 0) + 1);
  const units = [...counts]
    .map(([type, n]) => `${n} ${(n === 1 ? en.units : en.unitsPlural)[type].toLowerCase()}`)
    .join(', ');
  return [summaryLine('own', fill(en.turnSummary.unitsNew, { units }))];
}

/**
 * One line per army that arrived or stopped together; for single units one line per outcome:
 * a single unit by name, several as a count. An army that sees more enemies has its own line.
 */
function orderLines(orders: readonly OrderReport[]): SummaryLine[] {
  const armies: SummaryLine[] = [];
  const byOutcome = new Map<Exclude<OrderReport['outcome'], 'moreEnemies'>, OrderReport[]>();
  for (const entry of orders) {
    if (entry.outcome === 'moreEnemies') {
      const n = entry.enemies!;
      const template = n === 1 ? en.turnSummary.armyMoreEnemiesOne : en.turnSummary.armyMoreEnemies;
      armies.push(summaryLine('stopped', fill(template, { n })));
      continue;
    }
    if (entry.army) {
      armies.push(summaryLine('own', en.turnSummary.armyArrived));
      continue;
    }
    // Only a stop ends several orders at once, never an arrival.
    if ((entry.units ?? 1) > 1 && entry.outcome !== 'arrived') {
      const text = fill(en.turnSummary.armyOrders[entry.outcome], { n: entry.units! });
      armies.push(summaryLine('stopped', text));
      continue;
    }
    byOutcome.set(entry.outcome, [...(byOutcome.get(entry.outcome) ?? []), entry]);
  }
  const singles = [...byOutcome].map(([outcome, entries]) => {
    const single = orderOutcomeText(outcome, entries[0].unitType);
    const text =
      entries.length === 1
        ? single.text
        : fill(en.turnSummary.orders[outcome], { n: entries.length });
    return summaryLine(single.kind === 'error' ? 'stopped' : 'own', text);
  });
  return [...armies, ...singles];
}

/** Guards that woke up: bad news, like a stopped order. */
function guardLines(woken: NonNullable<TurnReport['woken']>): SummaryLine[] {
  if (woken.length === 0) return [];
  const text =
    woken.length === 1
      ? fill(en.turnSummary.guardWoken, { unit: en.units[woken[0].unitType] })
      : fill(en.turnSummary.guardsWoken, { n: woken.length });
  return [summaryLine('stopped', text)];
}

function reportLines(report: TurnReport, ctx: SummaryContext): SummaryLine[] {
  const nameOf = (id: number): string => ctx.cityNames?.[id] ?? en.cityPanel.fallbackName;
  const lines = hungerLines(report, nameOf);

  // Cities that can advance, one line per level they would reach (the line names it if alone).
  const ready = report.cities.filter((c) => ctx.canAdvance?.[c.cityId]);
  if (ready.length === 1) {
    const id = ready[0].cityId;
    const level = en.levels[ctx.canAdvance![id]];
    lines.push(summaryLine('own', fill(en.turnSummary.ready, { city: nameOf(id), level })));
  } else if (ready.length > 1) {
    const city = formatList(ready.map((c) => nameOf(c.cityId)));
    lines.push(summaryLine('own', fill(en.turnSummary.readyMany, { city })));
  }

  lines.push(...spawnedLines(report, ctx.spawnedUnits ?? []));

  if (report.units.starving) {
    const template =
      report.units.hungry && report.units.unpaid
        ? en.turnSummary.unitsHungryUnpaid
        : report.units.unpaid
          ? en.turnSummary.unitsUnpaid
          : en.turnSummary.unitsHungry;
    lines.push(summaryLine('upkeep', fill(template, { hp: militaryConfig.starvationDamage })));
  }
  if (report.units.lost > 0) {
    lines.push(summaryLine('loss', formatUnitsLost(report.units.lost)));
  }

  const capturing = ctx.capturing ?? [];
  // The capture line replaces "arrived".
  lines.push(
    ...orderLines(
      report.orders.filter(
        (o) => o.army || o.outcome !== 'arrived' || !capturing.some((c) => c.unitId === o.unitId),
      ),
    ),
  );
  lines.push(...guardLines(report.woken ?? []));
  for (const c of capturing) {
    const text = fill(en.capture.summary, { unit: en.units[c.unitType], city: c.city });
    lines.push(summaryLine('own', text));
  }
  if (report.captured.length > 0) {
    lines.push(summaryLine('own', formatCaptured(report.captured.map(nameOf))));
  }
  return lines;
}

/**
 * The lines of the message after a turn: news from the other players plus the player's own turn
 * report (null after the game is over). Only real news: growth and taxes are in the top bar.
 * Sorted by importance and capped; empty = show nothing.
 */
export function turnSummary(report: TurnReport | null, ctx: SummaryContext = {}): SummaryLine[] {
  const own = report ? reportLines(report, ctx) : [];
  return sortAndCap([...(ctx.news ?? []), ...own], gameConfig.summaryMaxLines);
}
