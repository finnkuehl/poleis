// Status snapshot of a regie game for the external recorder (plain JSON data, no DOM, no Pixi).
import { scoreOf } from '../core/rules/score';
import { population } from '../core/rules/workers';
import { axialToOffset } from '../core/hex/coords';
import type { GameState } from '../core/state';
import { CITY_LEVELS } from '../data';
import { cityName } from '../i18n/cityNames';
import { en } from '../i18n/en';
import { playerColorOf } from '../render/playerColor';
import { regieCivName } from './events';

export interface RegieScene {
  art: string;
  text: string;
  x: number;
  y: number;
}

export interface RegieStatus {
  runde: number;
  rundenLimit: number;
  amZug: number;
  beendet: boolean;
  sieger: number | null;
  zivilisationen: {
    id: number;
    name: string;
    farbe: string;
    einwohner: number;
    staedte: number;
    punkte: number;
    lebt: boolean;
  }[];
  staedte: {
    id: number;
    name: string;
    zivilisation: number;
    einwohner: number;
    stufe: number;
    stufeName: string;
    x: number;
    y: number;
  }[];
  szene: RegieScene | null;
}

export function buildStatus(state: GameState, scene: RegieScene | null = null): RegieStatus {
  return {
    runde: state.turn,
    rundenLimit: state.settings.turnLimit,
    amZug: state.currentPlayer,
    beendet: state.result !== null,
    sieger: state.result?.winner ?? null,
    zivilisationen: state.players.map((p) => ({
      id: p.id,
      name: regieCivName(state, p.id),
      farbe: `#${playerColorOf(state, p.id).toString(16).padStart(6, '0')}`,
      einwohner: population(state, p.id),
      staedte: state.cities.filter((c) => c.owner === p.id).length,
      punkte: scoreOf(state, p.id).total,
      lebt: p.alive,
    })),
    staedte: state.cities.map((c) => {
      const { col, row } = axialToOffset(c.center);
      return {
        id: c.id,
        name: cityName(c.nameIndex),
        zivilisation: c.owner,
        einwohner: c.residents,
        stufe: CITY_LEVELS.indexOf(c.level) + 1,
        stufeName: en.levels[c.level],
        x: col,
        y: row,
      };
    }),
    szene: scene ? { ...scene } : null,
  };
}
