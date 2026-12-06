// Start menu: continue, load, and the new game form with a preview of the map for the seed.
import { gameConfig, MAP_SIZES, mapgenConfig, type BuildingId, type MapSize } from '../data';
import { en } from '../i18n/en';
import { fill, formatTurns } from '../i18n/format';
import { SAVE_SLOT_COUNT, type SaveListEntry, type SaveSlot } from '../save';
import type { GameSettings } from '../core/state';
import { buildingIcon } from './art';
import { brandLogo } from './brand';
import { button, el } from './dom';
import {
  clampRivals,
  defaultColors,
  lowestFreeColor,
  pickColor,
  rivalOptions,
} from './hotseatSetup';
import { PLAYER_COLOR_COUNT, playerColorName, playerCssColor } from './playerColors';
import { findSave, savedAtText, saveSummaryText } from './saveText';
import { drawSeedPreview, previewAspect } from './seedPreview';

export interface StartMenuOptions {
  /** Seed the field starts with. */
  seed: string;
  saves: SaveListEntry[];
  onNewGame(settings: GameSettings, seedText: string): void;
  onContinue(): void;
  onLoad(slot: SaveSlot): void;
}

export interface StartMenu {
  show(): void;
  hide(): void;
  /** Refreshes the Continue button and the list of saved games (e.g. after returning to the menu). */
  setSaves(saves: SaveListEntry[]): void;
}

const PREVIEW_DELAY_MS = 250;
const NAME_MAX_LENGTH = 24;
const SIZE_IDS: readonly MapSize[] = ['small', 'normal', 'large'];
const SIZE_LABEL: Record<MapSize, string> = {
  small: en.startMenu.sizeSmall,
  normal: en.startMenu.sizeNormal,
  large: en.startMenu.sizeLarge,
};

/**
 * The miniatures standing on the front edge of the map card, back to front (later ones are
 * drawn on top). Their place and size are set in ui.css (`.start-menu__piece.is-…`).
 */
const VIGNETTE: readonly { id: BuildingId; className: string }[] = [
  { id: 'house', className: 'is-house' },
  { id: 'temple', className: 'is-temple' },
  { id: 'cityCenter', className: 'is-center' },
];

let uid = 0;

/** Seed text as the game uses it: trimmed and shortened to the maximum length. */
export function normalizeSeed(text: string): string {
  return text.trim().slice(0, mapgenConfig.seedMaxLength);
}

/** A random seed for the "New seed" button (the UI may use Math.random, core may not). */
export function randomSeed(): string {
  return String(Math.floor(Math.random() * 1_000_000));
}

interface ChoiceOption {
  value: string;
  label: string;
  sub?: string;
}

/** The cluster of miniatures in the player's color; `setColor` recolors them in place. */
function createVignette(color: string): { root: HTMLElement; setColor(color: string): void } {
  const root = el('div', 'start-menu__vignette');
  root.setAttribute('aria-hidden', 'true');
  for (const piece of VIGNETTE) {
    const slot = el('span', `start-menu__piece ${piece.className}`);
    slot.appendChild(buildingIcon(piece.id, color));
    root.appendChild(slot);
  }
  return {
    root,
    setColor(next) {
      // The owner-color layer of the drawn art (src/ui/art.ts): change its color without
      // reloading the images, so the pieces do not flicker or settle in again.
      root.querySelectorAll<HTMLElement>('.art__tint').forEach((tint) => {
        tint.style.backgroundColor = next;
      });
    },
  };
}

/** Radio group drawn as a segmented control (native radio inputs: keyboard and screen reader friendly). */
function segmented(
  legend: string,
  options: ChoiceOption[],
  selected: string,
  onChange: (value: string) => void,
): { root: HTMLElement; value(): string } {
  const group = `start-${uid++}`;
  const root = el('fieldset', 'field');
  root.appendChild(el('legend', 'field__label', legend));
  const row = el('div', 'segmented');
  let current = selected;
  for (const o of options) {
    const label = el('label', 'segmented__option');
    const input = el('input', 'segmented__input');
    input.type = 'radio';
    input.name = group;
    input.value = o.value;
    input.checked = o.value === selected;
    input.addEventListener('change', () => {
      current = o.value;
      onChange(o.value);
    });
    const face = el('span', 'segmented__face');
    face.appendChild(el('span', 'segmented__label', o.label));
    if (o.sub) face.appendChild(el('span', 'segmented__sub', o.sub));
    label.append(input, face);
    row.appendChild(label);
  }
  root.appendChild(row);
  return { root, value: () => current };
}

export function createStartMenu(root: HTMLElement, opts: StartMenuOptions): StartMenu {
  const screen = el('section', 'start-menu');
  screen.hidden = true;
  screen.setAttribute('aria-label', en.gameTitle);

  // The humans of the new game: up to `maxHumans` slots, the first `count` of them play. The
  // colors are always different (picking a taken one swaps).
  let count = 1;
  const colors = defaultColors(gameConfig.maxHumans);
  const names: string[] = Array.from({ length: gameConfig.maxHumans }, () => '');
  const color = (): number => colors[0];

  // ---- Left: title and the map card with miniatures standing on its front edge ----
  const hero = el('div', 'start-menu__hero');
  const head = el('header', 'start-menu__head');
  // The name is the logo: the Tholos mark with POLEIS in carved capitals (alt text = the name).
  const title = el('h1', 'start-menu__title');
  title.appendChild(brandLogo('lockup-horizontal', 'dark', 'start-menu__logo'));
  const rule = el('div', 'start-menu__rule meander');
  rule.setAttribute('aria-hidden', 'true');
  head.append(
    title,
    el('p', 'start-menu__motto', en.brandTagline),
    rule,
    el('p', 'start-menu__tagline', en.startMenu.tagline),
  );
  const previewBox = el('figure', 'start-menu__preview');
  const board = el('div', 'start-menu__board');
  const canvas = el('canvas', 'start-menu__canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', en.startMenu.previewLabel);
  const vignette = createVignette(playerCssColor(color()));
  board.append(canvas, vignette.root);
  const caption = el('figcaption', 'start-menu__caption');
  previewBox.append(board, caption);
  hero.append(head, previewBox);

  // ---- Right: continue, load, new game ----
  const main = el('div', 'start-menu__main');

  const continueBtn = button('start-menu__continue btn btn--primary', '');
  const continueTitle = el('span', 'start-menu__continue-title', en.startMenu.continueTitle);
  const continueDetail = el('span', 'start-menu__continue-detail');
  continueBtn.append(continueTitle, continueDetail);
  continueBtn.addEventListener('click', () => opts.onContinue());

  const loadToggle = button('btn btn--secondary start-menu__load-toggle', en.startMenu.loadTitle);
  const loadId = `start-load-${uid++}`;
  loadToggle.setAttribute('aria-expanded', 'false');
  loadToggle.setAttribute('aria-controls', loadId);
  const loadList = el('ul', 'save-list');
  loadList.id = loadId;
  loadList.hidden = true;
  loadToggle.addEventListener('click', () => {
    loadList.hidden = !loadList.hidden;
    loadToggle.setAttribute('aria-expanded', String(!loadList.hidden));
    loadToggle.textContent = loadList.hidden ? en.startMenu.loadTitle : en.startMenu.loadHide;
  });
  const saveBlock = el('div', 'start-menu__saves');
  saveBlock.append(continueBtn, loadToggle, loadList);

  const form = el('form', 'start-menu__form');
  form.noValidate = true;
  form.appendChild(el('h2', 'start-menu__section', en.startMenu.newGameTitle));

  // Number of players (hot-seat: several humans share the device)
  const players = segmented(
    en.startMenu.playersLabel,
    Array.from({ length: gameConfig.maxHumans }, (_, i) => ({
      value: String(i + 1),
      label: String(i + 1),
    })),
    String(count),
    (value) => {
      const before = count;
      count = Number(value);
      // New players take the lowest color nobody has yet.
      for (let i = before; i < count; i++) colors[i] = lowestFreeColor(colors.slice(0, i));
      buildRivals();
      syncPlayers();
    },
  );

  // One player: name and color as always
  const nameField = el('div', 'field');
  const nameId = `start-name-${uid++}`;
  const nameLabel = el('label', 'field__label', en.startMenu.nameLabel);
  nameLabel.htmlFor = nameId;
  const nameInput = el('input', 'text-input');
  nameInput.id = nameId;
  nameInput.type = 'text';
  nameInput.maxLength = NAME_MAX_LENGTH;
  nameInput.placeholder = en.defaultPlayerName;
  nameInput.autocomplete = 'off';
  nameInput.addEventListener('input', () => {
    names[0] = nameInput.value;
  });
  nameField.append(nameLabel, nameInput);

  /** Radio swatches for the color of player `index`; `sync` shows the current color. */
  function swatchGroup(index: number): { root: HTMLElement; sync(): void } {
    const root = el('div', 'swatches');
    const group = `start-${uid++}`;
    const inputs: HTMLInputElement[] = [];
    for (let i = 0; i < PLAYER_COLOR_COUNT; i++) {
      const label = el('label', 'swatch');
      const input = el('input', 'swatch__input');
      input.type = 'radio';
      input.name = group;
      input.value = String(i);
      input.setAttribute('aria-label', playerColorName(i));
      input.addEventListener('change', () => {
        const next = pickColor(colors.slice(0, count), index, i);
        next.forEach((c, k) => (colors[k] = c));
        syncPlayers();
      });
      const dot = el('span', 'swatch__dot');
      dot.style.background = playerCssColor(i);
      dot.title = playerColorName(i);
      label.append(input, dot);
      root.appendChild(label);
      inputs.push(input);
    }
    return {
      root,
      sync() {
        inputs.forEach((input, i) => (input.checked = i === colors[index]));
      },
    };
  }

  // Color (the miniatures on the map card follow player 1's)
  const colorField = el('fieldset', 'field');
  colorField.appendChild(el('legend', 'field__label', en.startMenu.colorLabel));
  const singleSwatches = swatchGroup(0);
  const colorName = el('p', 'field__hint', playerColorName(color()));
  colorField.append(singleSwatches.root, colorName);

  // Several players: one compact row each (name and the four colors)
  const playerRows = el('div', 'player-rows');
  const rowSyncs: (() => void)[] = [];
  const rowEls: HTMLElement[] = [];
  for (let i = 0; i < gameConfig.maxHumans; i++) {
    const row = el('fieldset', 'field player-row');
    row.appendChild(el('legend', 'field__label', fill(en.startMenu.playerLegend, { n: i + 1 })));
    const line = el('div', 'player-row__line');
    const input = el('input', 'text-input');
    input.type = 'text';
    input.maxLength = NAME_MAX_LENGTH;
    input.placeholder = fill(en.defaultHumanName, { n: i + 1 });
    input.setAttribute('aria-label', fill(en.startMenu.playerNameLabel, { n: i + 1 }));
    input.autocomplete = 'off';
    input.addEventListener('input', () => {
      names[i] = input.value;
    });
    const swatches = swatchGroup(i);
    line.append(input, swatches.root);
    row.appendChild(line);
    playerRows.appendChild(row);
    rowEls.push(row);
    rowSyncs.push(() => {
      swatches.sync();
      if (input.value !== names[i]) input.value = names[i];
    });
  }

  /** Shows the fields that fit the number of players and the current colors. */
  function syncPlayers(): void {
    const several = count > 1;
    nameField.hidden = several;
    colorField.hidden = several;
    playerRows.hidden = !several;
    rowEls.forEach((row, i) => (row.hidden = i >= count));
    if (nameInput.value !== names[0]) nameInput.value = names[0];
    singleSwatches.sync();
    rowSyncs.forEach((sync) => sync());
    colorName.textContent = playerColorName(color());
    vignette.setColor(playerCssColor(color()));
  }

  // Rivals: the choices depend on the number of players, so the control is rebuilt when it changes.
  let rivalCount: number = gameConfig.menuDefaultAiCount;
  const rivalsHost = el('div', 'rivals-host');
  function buildRivals(): void {
    rivalCount = clampRivals(rivalCount, count);
    const control = segmented(
      en.startMenu.rivalsLabel,
      rivalOptions(count).map((n) => ({ value: String(n), label: String(n) })),
      String(rivalCount),
      (value) => {
        rivalCount = Number(value);
      },
    );
    rivalsHost.replaceChildren(control.root);
  }
  buildRivals();

  /** The seed the preview shows and the game gets; an empty field uses the seed the menu opened with. */
  const currentSeed = (): string => normalizeSeed(seedInput.value) || normalizeSeed(opts.seed);

  // Map size and seed (both redraw the preview)
  let previewTimer: number | undefined;
  const seedInput = el('input', 'text-input');
  const redrawSoon = (): void => {
    window.clearTimeout(previewTimer);
    previewTimer = window.setTimeout(redraw, PREVIEW_DELAY_MS);
  };
  const size = segmented(
    en.startMenu.sizeLabel,
    SIZE_IDS.map((id) => ({
      value: id,
      label: SIZE_LABEL[id],
      sub: fill(en.startMenu.sizeDimensions, { w: MAP_SIZES[id].width, h: MAP_SIZES[id].height }),
    })),
    gameConfig.defaultSettings.mapSize,
    () => {
      applyAspect();
      redrawSoon();
    },
  );
  const currentSize = (): MapSize => size.value() as MapSize;
  const applyAspect = (): void => {
    previewBox.style.setProperty('--map-aspect', String(previewAspect(currentSize())));
  };
  function redraw(): void {
    const seed = currentSeed();
    caption.textContent = fill(en.startMenu.previewCaption, { seed });
    drawSeedPreview(canvas, seed, currentSize());
  }

  const seedField = el('div', 'field');
  const seedId = `start-seed-${uid++}`;
  const seedLabel = el('label', 'field__label', en.startMenu.seedLabel);
  seedLabel.htmlFor = seedId;
  seedInput.id = seedId;
  seedInput.type = 'text';
  seedInput.value = opts.seed;
  seedInput.maxLength = mapgenConfig.seedMaxLength;
  seedInput.autocomplete = 'off';
  seedInput.spellcheck = false;
  seedInput.addEventListener('input', redrawSoon);
  const newSeedBtn = button('btn btn--secondary', en.startMenu.newSeed);
  newSeedBtn.addEventListener('click', () => {
    seedInput.value = randomSeed();
    redrawSoon();
  });
  const seedRow = el('div', 'seed-row');
  seedRow.append(seedInput, newSeedBtn);
  seedField.append(seedLabel, seedRow, el('p', 'field__hint', en.startMenu.seedHint));

  // Ways to win
  const victory = { ...gameConfig.defaultSettings.victory };
  const victoryField = el('fieldset', 'field');
  victoryField.appendChild(el('legend', 'field__label', en.startMenu.victoryLabel));
  const victoryDefs: { key: keyof typeof victory; title: string; info: string }[] = [
    { key: 'points', title: en.startMenu.victoryPoints, info: en.startMenu.victoryPointsInfo },
    { key: 'wonder', title: en.startMenu.victoryWonder, info: en.startMenu.victoryWonderInfo },
    {
      key: 'conquest',
      title: en.startMenu.victoryConquest,
      info: en.startMenu.victoryConquestInfo,
    },
  ];
  const victoryInputs = new Map<string, HTMLInputElement>();
  const lockHint = el('p', 'field__hint', en.startMenu.victoryLocked);
  lockHint.hidden = true;
  const syncVictory = (): void => {
    const on = victoryDefs.filter((d) => victory[d.key]);
    for (const d of victoryDefs) {
      const input = victoryInputs.get(d.key);
      if (input) input.disabled = on.length === 1 && victory[d.key];
    }
    lockHint.hidden = on.length !== 1;
  };
  for (const d of victoryDefs) {
    const label = el('label', 'option');
    const input = el('input', 'option__input');
    input.type = 'checkbox';
    input.checked = victory[d.key];
    input.addEventListener('change', () => {
      victory[d.key] = input.checked;
      syncVictory();
    });
    victoryInputs.set(d.key, input);
    const text = el('span', 'option__text');
    text.append(el('span', 'option__title', d.title), el('span', 'option__info', d.info));
    label.append(input, text);
    victoryField.appendChild(label);
  }
  victoryField.appendChild(lockHint);
  syncVictory();

  const limit = el(
    'p',
    'field__hint',
    fill(en.startMenu.turnLimit, { turns: formatTurns(gameConfig.defaultSettings.turnLimit) }),
  );

  const foundBtn = button('btn btn--primary start-menu__found', en.startMenu.found);
  foundBtn.type = 'submit';
  form.append(
    players.root,
    nameField,
    colorField,
    playerRows,
    rivalsHost,
    size.root,
    seedField,
    victoryField,
    limit,
    foundBtn,
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const settings: GameSettings = {
      ...gameConfig.defaultSettings,
      aiCount: rivalCount,
      mapSize: currentSize(),
      victory: { ...victory },
      humans: Array.from({ length: count }, (_, i) => ({
        name: names[i].trim().slice(0, NAME_MAX_LENGTH),
        color: colors[i],
      })),
    };
    opts.onNewGame(settings, currentSeed());
  });

  main.append(saveBlock, form);
  const inner = el('div', 'start-menu__inner');
  inner.append(hero, main);
  screen.appendChild(inner);
  root.appendChild(screen);
  applyAspect();
  syncPlayers();

  function setSaves(saves: SaveListEntry[]): void {
    const auto = findSave(saves, 'auto');
    continueBtn.hidden = !auto;
    if (auto) continueDetail.textContent = saveSummaryText(auto.summary);
    // The found button is the main action unless there is a game to continue.
    foundBtn.className = `btn start-menu__found ${auto ? 'btn--secondary' : 'btn--primary'}`;
    const slots: SaveSlot[] = Array.from(
      { length: SAVE_SLOT_COUNT },
      (_, i) => (i + 1) as SaveSlot,
    );
    loadList.replaceChildren(
      ...slots.map((slot) => {
        const entry = findSave(saves, slot);
        const li = el('li', 'save-list__item');
        const row = button('save-row', '');
        row.disabled = !entry;
        row.append(
          el('span', 'save-row__name', fill(en.gameMenu.slot, { n: slot })),
          el(
            'span',
            'save-row__detail',
            entry ? saveSummaryText(entry.summary) : en.gameMenu.empty,
          ),
        );
        if (entry) {
          row.appendChild(el('span', 'save-row__date', savedAtText(entry.savedAt)));
          row.addEventListener('click', () => opts.onLoad(slot));
        }
        li.appendChild(row);
        return li;
      }),
    );
    const hasManual = slots.some((slot) => findSave(saves, slot));
    loadToggle.hidden = !hasManual;
    if (!hasManual) loadList.hidden = true;
  }
  setSaves(opts.saves);

  return {
    show() {
      screen.hidden = false;
      redraw();
    },
    hide() {
      screen.hidden = true;
      window.clearTimeout(previewTimer);
    },
    setSaves,
  };
}
