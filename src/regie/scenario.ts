// Scenario of the director mode: types and validation of the JSON from the URL.
// The field names are German on purpose: they are an external interface.
import { gameConfig, MAP_SIZES, type MapSize } from '../data/game';
import { mapgenConfig } from '../data/mapgen';
import { regieMessages as msg } from './messages';

export type RegieFormat = 'zeitraffer' | 'kartenflug' | 'moment';

/** "ereignis" (the place of the event) is only allowed in the format "moment". */
export type CameraPlace = 'hauptstadt' | 'karte' | 'groessteStadt' | 'land' | 'ereignis';
const PLACES: readonly string[] = ['hauptstadt', 'karte', 'groessteStadt', 'land', 'ereignis'];

/** Event ids as made by events(): r<round>-<kind>-<number>, for example "r33-stadtErobert-1". */
const EVENT_ID = /^r(\d+)-[A-Za-z]+-\d+$/;

/** Camera target of a keyframe: either a named place or a tile position. */
export type CameraTarget =
  { kind: 'place'; place: CameraPlace } | { kind: 'tile'; x: number; y: number };

export interface CameraKeyframe {
  /** Position in the clip, 0 to 1. */
  t: number;
  target: CameraTarget;
  /** Scenario zoom: 1.0 = the whole map fits the image width; "fuellend" = map covers the image. */
  zoom: number | 'fuellend';
}

export interface Scenario {
  format: RegieFormat;
  seedText: string;
  /** Total number of civilizations (1-4); all are played by the AI. */
  civCount: number;
  mapSize: MapSize;
  /** First and last round to show (kartenflug: 1 to 1, unused). */
  roundFrom: number;
  roundTo: number;
  /** Format "moment" with "ereignis": the event id from events(); otherwise null. */
  eventId: string | null;
  /** Format "moment" with "ereignis": rounds shown before the event (0 to 20); otherwise 1. */
  leadRounds: number;
  durationSec: number;
  fps: number;
  totalFrames: number;
  ui: boolean;
  fog: boolean;
  camera: CameraKeyframe[];
}

export type ParseResult = { ok: true; scenario: Scenario } | { ok: false; error: string };

const SIZES: Record<string, MapSize> = {
  klein: 'small',
  mittel: 'normal',
  gross: 'large',
  groß: 'large',
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isInt = (v: unknown): v is number => isNum(v) && Number.isInteger(v);
const fail = (error: string): ParseResult => ({ ok: false, error });

function parseKeyframes(
  raw: unknown,
  mapSize: MapSize,
  format: RegieFormat,
): CameraKeyframe[] | string {
  if (raw === undefined) return [{ t: 0, target: { kind: 'place', place: 'karte' }, zoom: 1 }];
  if (!Array.isArray(raw) || raw.length === 0) return msg.kameraArray;
  const size = MAP_SIZES[mapSize];
  const result: CameraKeyframe[] = [];
  for (let i = 0; i < raw.length; i++) {
    const name = `${msg.keyframe}${i + 1}`;
    const k: unknown = raw[i];
    if (typeof k !== 'object' || k === null || Array.isArray(k)) return name + msg.keyframeObject;
    const o = k as Record<string, unknown>;
    const prevT = i > 0 ? result[i - 1].t : 0;
    if (!isNum(o.t) || o.t < 0 || o.t > 1 || o.t < prevT) return name + msg.keyframeT;
    const zoomOk = o.zoom === 'fuellend' || (isNum(o.zoom) && o.zoom >= 0.2 && o.zoom <= 20);
    if (!zoomOk) return name + msg.keyframeZoom;
    const hasZiel = o.ziel !== undefined;
    const hasXY = o.x !== undefined || o.y !== undefined;
    if (hasZiel === hasXY) return name + msg.keyframePosition;
    let target: CameraTarget;
    if (hasZiel) {
      if (typeof o.ziel !== 'string' || !PLACES.includes(o.ziel)) return name + msg.keyframeZiel;
      if (o.ziel === 'ereignis' && format !== 'moment') return name + msg.keyframeEreignis;
      target = { kind: 'place', place: o.ziel as CameraPlace };
    } else {
      if (
        !isNum(o.x) ||
        !isNum(o.y) ||
        o.x < 0 ||
        o.x > size.width - 1 ||
        o.y < 0 ||
        o.y > size.height - 1
      ) {
        return `${name}${msg.keyframeXY}${size.width - 1}, y 0 to ${size.height - 1}).`;
      }
      target = { kind: 'tile', x: o.x, y: o.y };
    }
    result.push({ t: o.t, target, zoom: o.zoom as number | 'fuellend' });
  }
  return result;
}

/** Parses and validates the scenario text; returns the FIRST problem as one sentence. */
export function parseScenario(text: string | null): ParseResult {
  if (text === null || text.trim() === '') return fail(msg.missingScenario);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail(msg.invalidJson);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return fail(msg.notAnObject);
  const o = raw as Record<string, unknown>;

  if (o.format !== 'zeitraffer' && o.format !== 'kartenflug' && o.format !== 'moment') {
    return fail(msg.format);
  }
  const format: RegieFormat = o.format;

  let seedText: string;
  if (isNum(o.seed)) seedText = String(o.seed);
  else if (typeof o.seed === 'string' && o.seed.trim() !== '') seedText = o.seed;
  else return fail(msg.seed);
  seedText = seedText.trim().slice(0, mapgenConfig.seedMaxLength);

  if (!isInt(o.kiSpieler) || o.kiSpieler < 1 || o.kiSpieler > 4) return fail(msg.kiSpieler);
  const mapSize = typeof o.kartenGroesse === 'string' ? SIZES[o.kartenGroesse] : undefined;
  if (mapSize === undefined) return fail(msg.kartenGroesse);

  const turnLimit = gameConfig.defaultSettings.turnLimit;
  let roundFrom = 1;
  let roundTo = 1;
  let eventId: string | null = null;
  let leadRounds = 1;
  if (format === 'moment') {
    if ((o.runden === undefined) === (o.ereignis === undefined)) return fail(msg.momentSource);
    if (o.vorlaufRunden !== undefined) {
      if (!isInt(o.vorlaufRunden) || o.vorlaufRunden < 0 || o.vorlaufRunden > 20) {
        return fail(msg.vorlaufRunden);
      }
      leadRounds = o.vorlaufRunden;
    }
    if (o.ereignis !== undefined) {
      const match = typeof o.ereignis === 'string' ? EVENT_ID.exec(o.ereignis) : null;
      const round = match ? Number(match[1]) : 0;
      if (!match || round < 1 || round > turnLimit) return fail(msg.ereignis);
      eventId = o.ereignis as string;
      roundFrom = Math.max(1, round - leadRounds);
      roundTo = round;
    }
  }
  if (
    format === 'zeitraffer' ||
    (format === 'moment' && eventId === null) ||
    (format === 'kartenflug' && o.runden !== undefined)
  ) {
    if (o.runden === undefined) return fail(msg.rundenRequired);
    const r = o.runden;
    if (
      !Array.isArray(r) ||
      r.length !== 2 ||
      !isInt(r[0]) ||
      !isInt(r[1]) ||
      r[0] < 1 ||
      r[0] > r[1] ||
      r[1] > turnLimit
    ) {
      return fail(`${msg.runden}${turnLimit}.`);
    }
    [roundFrom, roundTo] = [r[0], r[1]];
  }

  if (!isNum(o.dauerSek) || o.dauerSek <= 0 || o.dauerSek > 600) return fail(msg.dauerSek);
  if (!isInt(o.fps) || o.fps < 1 || o.fps > 120) return fail(msg.fps);
  const totalFrames = Math.round(o.dauerSek * o.fps);
  if (totalFrames < 1) return fail(msg.totalFrames);

  if (o.ui !== undefined && typeof o.ui !== 'boolean') return fail(msg.ui);
  if (o.nebel !== undefined && typeof o.nebel !== 'boolean') return fail(msg.nebel);

  const camera = parseKeyframes(o.kamera, mapSize, format);
  if (typeof camera === 'string') return fail(camera);

  return {
    ok: true,
    scenario: {
      format,
      seedText,
      civCount: o.kiSpieler,
      mapSize,
      roundFrom,
      roundTo,
      eventId,
      leadRounds,
      durationSec: o.dauerSek,
      fps: o.fps,
      totalFrames,
      ui: o.ui === true,
      fog: o.nebel === true,
      camera,
    },
  };
}
