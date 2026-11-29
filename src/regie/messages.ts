// All texts of the director mode ("Regie mode"), in English.
// They are deliberately NOT in src/i18n/en.ts, so the public bundle stays unchanged.

export const regieMessages = {
  missingScenario: 'The URL has no "szenario" parameter. Add ?regie=1&szenario=<JSON>.',
  invalidJson: 'The "szenario" parameter is not valid JSON.',
  notAnObject: 'The scenario must be a JSON object.',
  format: 'Unknown "format". Supported formats: "zeitraffer", "kartenflug", "moment".',
  seed: '"seed" must be a finite number or a non-empty text.',
  kiSpieler: '"kiSpieler" must be a whole number from 1 to 4.',
  kartenGroesse: '"kartenGroesse" must be "klein", "mittel" or "gross".',
  runden: '"runden" must be [von, bis] with whole numbers and 1 <= von <= bis <= ',
  momentSource:
    'The format "moment" needs either "ereignis" (an id from events()) or "runden", not both and not neither.',
  ereignis: '"ereignis" must be an event id from events(), for example "r33-stadtErobert-1".',
  vorlaufRunden: '"vorlaufRunden" must be a whole number from 0 to 20.',
  rundenRequired: '"runden" is required for the format "zeitraffer".',
  dauerSek: '"dauerSek" must be a number greater than 0 and at most 600.',
  fps: '"fps" must be a whole number from 1 to 120.',
  totalFrames: '"dauerSek" times "fps" must give at least one frame.',
  ui: '"ui" must be true or false.',
  nebel: '"nebel" must be true or false.',
  kameraArray: '"kamera" must be a list with at least one keyframe.',
  keyframe: 'Keyframe ',
  keyframeObject: ' of "kamera" must be an object.',
  keyframeT: ' of "kamera": "t" must be a number from 0 to 1, not smaller than the one before.',
  keyframeZoom: ' of "kamera": "zoom" must be a number from 0.2 to 20 or "fuellend".',
  keyframePosition:
    ' of "kamera": give either "ziel" ("hauptstadt", "karte", "groessteStadt", "land" or "ereignis") or both "x" and "y", not both and not neither.',
  keyframeZiel:
    ' of "kamera": "ziel" must be "hauptstadt", "karte", "groessteStadt", "land" or "ereignis".',
  keyframeEreignis: ' of "kamera": "ziel": "ereignis" needs the format "moment".',
  keyframeXY: ' of "kamera": "x" and "y" must be tile coordinates inside the map (x 0 to ',
  attackerFell: "{other}'s {otherUnit} beat back {civ}'s {unit}",
  cityAdvanced: "{civ}'s {city} grew into a {level}",
  battle: 'Battle between {civs}{near}: {fights} fights, {losses} lost',
  battleLossOne: '1 unit',
  battleLossMany: '{n} units',
  battleNear: ' near {city}',
  fourthCivName: 'Macedon',
  traceMismatch: 'Internal error: the replayed AI turn differs from the played one.',
  unknownEvent:
    'Unknown event id (take one from events() of the same seed, civilizations and map size): ',
  loadFailed: 'Director mode failed: ',
} as const;
