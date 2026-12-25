// Unit figures/tokens, fog of war and attack-target outlines and labels.
import { Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { hexCorners, hexToPixel, neighbors, pixelToHex, type Hex } from '../core/hex';
import { hexAtIndex, inBounds, tileIndex } from '../core/map';
import { visibleTiles } from '../core/rules/vision';
import type { GameState, MapState, PlayerId } from '../core/state';
import { militaryConfig, UNITS, type UnitId } from '../data';
import { createArtObject, NO_ART, setArtLayer, type ArtSet } from './art';
import { ART_CANVAS, artModeOf, depthKey, drawsOwnerDisc, type ArtMode } from './artLayout';
import { hexSize } from './config';
import {
  buildingsShownTo,
  fogEdgeMask,
  fogShade,
  fogSignature,
  fogState,
  hpBarColor,
  type FogState,
} from './fog';
import { cargoBadgeCount, unitsShownTo } from './groundworks';
import { insetBands } from './geometry';
import { playerColorOf } from './playerColor';
import { tileRng } from './terrain';
import { theme } from './theme';

/** An attackable enemy tile with the expected result shown on it (e.g. "-3 skull"). */
export interface AttackTarget {
  hex: Hex;
  label: string;
}

export interface UnitLayers {
  /** The unit figures with HP bars and cargo badges. */
  units: Container;
  /** Fog of war (under the units: hidden units are not drawn at all). */
  fog: Graphics;
  /** Fill and outline of attack targets (under the figures). */
  attackShapes: Graphics;
  /** Expected-result labels on attack targets (above everything but the drag ghost). */
  attackLabels: Container;
  /** Drag ghost, to be added on top of everything. */
  ghost: Container;
  update(state: GameState, viewer: PlayerId): void;
  /** Test option: no fog, enemy units drawn everywhere. Takes effect on the next update. */
  setRevealAll(value: boolean): void;
  setAttackTargets(targets: readonly AttackTarget[]): void;
  /** Semi-transparent ghost token at world position (x, y); null hides it. */
  setGhost(unit: { type: string; owner: number } | null, x?: number, y?: number): void;
}

function flatCorners(h: Hex, size = hexSize): number[] {
  return hexCorners(hexToPixel(h, hexSize), size).flatMap((p) => [p.x, p.y]);
}

/**
 * Lowest top edge of an HP bar (below the tile center, world px) that keeps the whole bar inside
 * the tile: its lower corners must stay clear of the two lower hex edges.
 */
export function hpBarLowest(barW: number, barH: number, size = hexSize): number {
  // Below y = size / 2 the hex narrows: half width = (size - y) * sqrt(3)
  return size - (barW / 2 + 2) / Math.sqrt(3) - barH;
}

/** Fills all polygons at once (one draw instruction). */
function fillAll(g: Graphics, polys: readonly number[][], color: number, alpha: number): void {
  if (polys.length === 0) return;
  for (const p of polys) g.poly(p);
  g.fill({ color, alpha });
}

/**
 * Cloud puffs for the unexplored mist as stacked circles [x, y, r]. Candidates sit on a jittered
 * world-space grid (independent of the hex grid); each radius is capped by the distance to the
 * nearest explored tile so a puff never reaches over known land.
 */
const layoutCache = new Map<string, MapLayout>();
interface MapLayout {
  /** Neighbor tile indices, 6 per tile (-1 outside the map) */
  nbr: Int32Array;
  /** Puff candidates (one per world-grid cell): position, radius cap from the map border, tile (-1: never a puff) */
  px: Float32Array;
  py: Float32Array;
  pr: Float32Array;
  ptile: Int32Array;
}
/** Static per-map-size data for the puffs, computed once (not on every fog change). */
function mapLayout(map: MapState): MapLayout {
  const key = `${map.width}x${map.height}`;
  const hit = layoutCache.get(key);
  if (hit) return hit;
  const n = map.width * map.height;
  const nbr = new Int32Array(n * 6);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const h = hexAtIndex(map, i);
    const ns = neighbors(h);
    for (let e = 0; e < 6; e++) nbr[i * 6 + e] = tileIndex(map, ns[e]);
    const c = hexToPixel(h, hexSize);
    x0 = Math.min(x0, c.x);
    y0 = Math.min(y0, c.y);
    x1 = Math.max(x1, c.x);
    y1 = Math.max(y1, c.y);
  }
  const step = theme.fogPuffSpacing * hexSize;
  const [r0, r1] = theme.fogPuffRadius;
  const xs: number[] = [];
  const ys: number[] = [];
  const rs: number[] = [];
  const ts: number[] = [];
  for (let gy = Math.floor(y0 / step); gy <= Math.ceil(y1 / step); gy++) {
    for (let gx = Math.floor(x0 / step); gx <= Math.ceil(x1 / step); gx++) {
      const rng = tileRng(gx, gy, 77);
      const x = (gx + (rng() - 0.5) * theme.fogPuffJitter) * step;
      const y = (gy + (rng() - 0.5) * theme.fogPuffJitter) * step;
      const radius = (r0 + rng() * (r1 - r0)) * hexSize;
      // Keep clear of the map border (distance to the rectangle of tile centers + a bit)
      const edge = Math.min(x - x0, x1 - x, y - y0, y1 - y) + 0.5 * hexSize;
      const h = pixelToHex({ x, y }, hexSize);
      const usable = fogShade(x, y) >= theme.fogPuffMinShade && inBounds(map, h);
      xs.push(x);
      ys.push(y);
      rs.push(Math.min(radius, edge));
      ts.push(usable ? tileIndex(map, h) : -1);
    }
  }
  const layout = {
    nbr,
    px: Float32Array.from(xs),
    py: Float32Array.from(ys),
    pr: Float32Array.from(rs),
    ptile: Int32Array.from(ts),
  };
  layoutCache.set(key, layout);
  return layout;
}

/**
 * Cloud puff radii for the unexplored mist, one per candidate of `mapLayout` (0 = no puff). The
 * radius is capped by the distance to the nearest explored tile, so a puff never reaches over
 * known land.
 */
function cloudPuffs(layout: MapLayout, states: readonly FogState[]): Float32Array {
  const n = states.length;
  const { nbr, pr, ptile } = layout;
  // Hex distance of every tile to the nearest non-hidden tile (multi-source BFS)
  const depth = new Uint8Array(n).fill(99);
  let queue: number[] = [];
  for (let i = 0; i < n; i++) {
    if (states[i] !== 'hidden') {
      depth[i] = 0;
      queue.push(i);
    }
  }
  while (queue.length > 0) {
    const next: number[] = [];
    for (const i of queue) {
      for (let e = 0; e < 6; e++) {
        const j = nbr[i * 6 + e];
        if (j < 0 || depth[j] <= depth[i] + 1) continue;
        depth[j] = depth[i] + 1;
        next.push(j);
      }
    }
    queue = next;
  }
  const out = new Float32Array(pr.length);
  for (let k = 0; k < pr.length; k++) {
    if (ptile[k] < 0) continue;
    const d = depth[ptile[k]];
    if (d === 0 || d === 99) continue;
    // Distance from this tile center to the explored hex edge is about (d * 1.73 - 0.87) sizes
    const room = (d * Math.sqrt(3) - 0.87 - theme.fogPuffMargin) * hexSize;
    const r = Math.min(pr[k], room);
    if (r >= 0.5 * hexSize) out[k] = r;
  }
  return out;
}

/** Soft white radial-gradient blob, created once and shared by all cloud puffs. */
let puffTexture: Texture | null = null;
function getPuffTexture(): Texture {
  if (puffTexture) return puffTexture;
  const n = theme.fogPuffTextureSize;
  const canvas = document.createElement('canvas');
  canvas.width = n;
  canvas.height = n;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    // Eased falloff (no visible edge): opacity 1 in the middle to 0 at the rim
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      g.addColorStop(t, `rgba(255,255,255,${(1 - t * t * (3 - 2 * t)).toFixed(3)})`);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, n, n);
  }
  puffTexture = Texture.from(canvas);
  return puffTexture;
}

/** `art`: the loaded unit art (missing entries fall back to token + emoji). */
export function createUnitLayers(art: ArtSet = NO_ART): UnitLayers {
  const units = new Container();
  /** Colored tokens under emoji and old flat art. */
  const tokens = new Graphics();
  /** Unit art and emoji, sorted by row (a lower figure overlaps the one above). */
  const figures = new Container();
  figures.sortableChildren = true;
  /** HP bars, above all figures so they stay readable. */
  const bars = new Graphics();
  /** Cargo badges (count of passengers) on own ships, above the bars. */
  const badges = new Container();
  units.addChild(tokens, figures, bars, badges);
  const badgeTexts = new Map<number, Text>();
  const fog = new Graphics();
  const attackShapes = new Graphics();
  const attackLabels = new Container();

  /** Visuals of one unit, created/destroyed only when units appear/disappear. */
  interface UnitVisual {
    type: string;
    mode: ArtMode;
    /** Art container [owner layer, art] or the fallback emoji; moved, sorted and faded as one piece. */
    root: Container;
    accent: Sprite | null;
  }
  const visuals = new Map<number, UnitVisual>();

  function createVisual(type: UnitId): UnitVisual {
    const asset = art.units[type];
    const mode = artModeOf(asset);
    let visual: UnitVisual;
    if (asset) {
      const { root, accent } = createArtObject(asset);
      visual = { type, mode, root, accent };
    } else {
      const icon = new Text({
        text: UNITS[type].icon,
        style: { fontSize: hexSize * theme.unitIconSizeFactor, fontFamily: theme.fontFamily },
        resolution: 2,
      });
      icon.anchor.set(0.5);
      visual = { type, mode, root: icon, accent: null };
    }
    figures.addChild(visual.root);
    return visual;
  }
  let fogSig = '';
  /** Test option: show the whole map (no fog, enemy units everywhere). */
  let revealAll = false;
  /** Latest state, for the colors of the drag ghost. */
  let lastState: GameState | null = null;

  function drawUnits(state: GameState, viewer: PlayerId, visible: readonly boolean[] | null): void {
    tokens.clear();
    bars.clear();
    const badgeSeen = new Set<number>();
    const seen = new Set<number>();
    // On a tile with a building the viewer sees, the unit steps aside to the front of the tile
    const buildingTiles = new Set<number>();
    for (const b of buildingsShownTo(state, viewer, revealAll)) {
      buildingTiles.add(tileIndex(state.map, b.hex));
    }
    const radius = hexSize * theme.unitRadiusFactor;
    const barW = hexSize * theme.hpBarWidthFactor;
    const barH = hexSize * theme.hpBarHeightFactor;
    // Enemy units only where the viewer currently sees (the same filter as the unit footprints)
    for (const u of unitsShownTo(state, viewer, revealAll, visible)) {
      const idx = tileIndex(state.map, u.hex);
      seen.add(u.id);
      const def = UNITS[u.type];
      const base = hexToPixel(u.hex, hexSize);
      const cx = base.x;
      const front = buildingTiles.has(idx);
      const cy = base.y + (front ? theme.ground.unitFrontOffset * hexSize : 0);
      const done = u.owner === viewer && u.movesLeft === 0 && (u.attacked || u.hasMoved);
      const alpha = done ? theme.unitDoneAlpha : 1;
      const color = playerColorOf(state, u.owner);

      let v = visuals.get(u.id);
      if (!v || v.type !== u.type) {
        // destroy() keeps the shared textures (only Text frees its own)
        v?.root.destroy({ children: true });
        v = createVisual(u.type);
        visuals.set(u.id, v);
      }
      // Units move: position and draw order are updated every time. The layers do not overlap,
      // so fading the whole container looks right.
      v.root.position.set(cx, cy);
      v.root.zIndex = depthKey(u.hex);
      v.root.alpha = alpha;
      if (v.accent) v.accent.tint = color;

      const disc = drawsOwnerDisc(v.mode);
      if (disc) {
        // A drawn token gets a soft ground shadow to the lower right (the art has its own)
        tokens.ellipse(cx + radius * 0.12, cy + radius * 0.35, radius * 1.05, radius * 0.5).fill({
          color: theme.terrainPaint.shadowColor,
          alpha: theme.ground.unitShadowAlpha * alpha,
        });
        tokens
          .circle(cx, cy, radius)
          .fill({ color, alpha })
          .stroke({ color: theme.unitRimColor, width: theme.unitRimWidth, alpha });
      }
      // HP bar under the token (the art's token is a flat 2:1 ellipse); at the front of a tile it
      // moves up onto the token's front rim, so it stays inside the tile
      const asset = art.units[u.type];
      const tokenBottom =
        disc || !asset ? radius : (ART_CANVAS.unit.baseWidth / 4) * asset.placement.scale;
      const share = Math.max(0, Math.min(1, u.hp / def.hp));
      const bx = cx - barW / 2;
      const by = Math.min(cy + tokenBottom + 2, base.y + hpBarLowest(barW, barH));
      bars.rect(bx, by, barW, barH).fill({ color: theme.hpBarBackColor, alpha });
      bars.rect(bx, by, barW * share, barH).fill({ color: hpBarColor(share), alpha });
      if (u.owner !== viewer) {
        // Rim just outside the bar
        const rim = theme.hpBarEnemyRimWidth;
        bars
          .rect(bx - rim / 2, by - rim / 2, barW + rim, barH + rim)
          .stroke({ color: theme.hpBarEnemyRimColor, width: rim, alpha });
      }

      // Guard badge: a small shield at the upper left of the token (own units only)
      if (u.owner === viewer && u.guard) {
        const br = hexSize * theme.guardBadgeRadiusFactor;
        const gx = cx - radius * 0.85;
        const gy = cy - radius * 0.85;
        bars
          .circle(gx, gy, br)
          .fill({ color: theme.guardBadgeColor, alpha })
          .stroke({ color: theme.guardBadgeRimColor, width: theme.unitRimWidth, alpha });
        const w = br * 0.55;
        bars
          .moveTo(gx - w, gy - w)
          .lineTo(gx + w, gy - w)
          .lineTo(gx + w, gy)
          .quadraticCurveTo(gx + w, gy + w * 0.8, gx, gy + w * 1.25)
          .quadraticCurveTo(gx - w, gy + w * 0.8, gx - w, gy)
          .closePath()
          .fill({ color: theme.guardShieldColor, alpha });
      }

      // Cargo badge: a round bubble with the passenger count at the upper right of the token
      const cargo = cargoBadgeCount(state, u, viewer);
      if (cargo !== null) {
        badgeSeen.add(u.id);
        const br = hexSize * theme.cargoBadgeRadiusFactor;
        const bxc = cx + radius * 0.85;
        const byc = cy - radius * 0.85;
        bars
          .circle(bxc, byc, br)
          .fill({ color: theme.cargoBadgeColor, alpha })
          .stroke({ color: theme.cargoBadgeRimColor, width: theme.unitRimWidth, alpha });
        let label = badgeTexts.get(u.id);
        if (!label) {
          label = new Text({
            text: '',
            style: {
              fontSize: br * 1.5,
              fontWeight: 'bold',
              fill: theme.cargoBadgeTextColor,
              fontFamily: theme.fontFamily,
            },
            resolution: 2,
          });
          label.anchor.set(0.5);
          badges.addChild(label);
          badgeTexts.set(u.id, label);
        }
        label.text = String(cargo);
        label.position.set(bxc, byc);
        label.alpha = alpha;
      }
    }
    // Health bars of damaged watchtowers (any owner) on tiles the viewer sees right now, at the
    // tower's foot (the target label sits above the tower)
    const towerMax = militaryConfig.defense.towerHp;
    const tBarW = hexSize * theme.towerHpBarWidthFactor;
    const tBarH = hexSize * theme.towerHpBarHeightFactor;
    for (const b of state.buildings) {
      if (b.type !== 'borderTower' || b.hp === undefined || b.hp >= towerMax) continue;
      if (visible && !visible[tileIndex(state.map, b.hex)]) continue;
      const base = hexToPixel(b.hex, hexSize);
      const share = Math.max(0, Math.min(1, b.hp / towerMax));
      const bx = base.x - tBarW / 2;
      const by = base.y + hexSize * theme.towerHpBarOffsetFactor;
      bars.rect(bx, by, tBarW, tBarH).fill({ color: theme.hpBarBackColor });
      bars.rect(bx, by, tBarW * share, tBarH).fill({ color: hpBarColor(share) });
    }
    for (const [id, t] of badgeTexts) {
      if (badgeSeen.has(id)) continue;
      t.destroy();
      badgeTexts.delete(id);
    }
    for (const [id, v] of visuals) {
      if (seen.has(id)) continue;
      v.root.destroy({ children: true });
      visuals.delete(id);
    }
  }

  // Cloud puffs: pooled sprites (one per puff) that are reused between redraws.
  const puffLayer = new Container();
  fog.addChild(puffLayer);
  // One sprite per puff candidate; a sprite is only touched when its radius changed.
  let puffRadii = new Float32Array(0);
  function placePuffs(layout: MapLayout, radii: Float32Array): void {
    if (puffRadii.length !== radii.length) {
      puffLayer.removeChildren().forEach((c) => c.destroy());
      puffRadii = new Float32Array(radii.length);
      for (let i = 0; i < radii.length; i++) {
        const sp = new Sprite(getPuffTexture());
        sp.anchor.set(0.5);
        sp.tint = theme.fogPuffColor;
        sp.alpha = theme.fogPuffAlpha;
        sp.visible = false;
        sp.position.set(layout.px[i], layout.py[i]);
        puffLayer.addChild(sp);
      }
    }
    for (let i = 0; i < radii.length; i++) {
      const r = radii[i];
      if (puffRadii[i] === r) continue;
      puffRadii[i] = r;
      const sp = puffLayer.children[i];
      sp.visible = r > 0;
      if (r > 0) sp.scale.set((2 * r) / theme.fogPuffTextureSize);
    }
  }

  function drawFog(state: GameState, viewer: PlayerId, visible: readonly boolean[]): void {
    const explored = state.players.find((p) => p.id === viewer)?.explored ?? [];
    const sig = fogSignature(explored, visible);
    if (sig === fogSig) return;
    fogSig = sig;
    fog.clear();
    const map = state.map;
    const states: FogState[] = [];
    for (let i = 0; i < visible.length; i++) states.push(fogState(explored, visible, i));

    // Unexplored: one uniform opaque mist color, drawn a little larger than the tile so no seams
    // show; large soft cloud banks (puffs) on a world grid are added on top.
    const mist: number[][] = [];
    const dim: number[][] = [];
    const feather: number[][] = [];
    const dimFeather: number[][] = [];
    for (let i = 0; i < states.length; i++) {
      const h = hexAtIndex(map, i);
      const c = hexToPixel(h, hexSize);
      const f = states[i];
      if (f === 'hidden') {
        mist.push(flatCorners(h, hexSize + 0.5));
        continue;
      }
      if (f === 'dim') dim.push(flatCorners(h, hexSize));
      // Feathered edge on explored tiles next to unexplored ones: stacked translucent bands
      const corners = hexCorners(c, hexSize);
      const toHidden = fogEdgeMask(map, h, states, 'hidden');
      if (toHidden.some(Boolean)) {
        for (const d of theme.fogFeatherDepths) {
          for (const b of insetBands(c, corners, toHidden, d * hexSize)) {
            feather.push(b.flatMap((p) => [p.x, p.y]));
          }
        }
      }
      // Softer edge where visible tiles meet dimmed ones
      if (f === 'clear') {
        const toDim = fogEdgeMask(map, h, states, 'dim');
        if (toDim.some(Boolean)) {
          for (const d of theme.fogDimFeatherDepths) {
            for (const b of insetBands(c, corners, toDim, d * hexSize)) {
              dimFeather.push(b.flatMap((p) => [p.x, p.y]));
            }
          }
        }
      }
    }
    fillAll(fog, mist, theme.fogHiddenColor, 1);
    const lay = mapLayout(map);
    placePuffs(lay, cloudPuffs(lay, states));
    fillAll(fog, dim, theme.fogDimColor, theme.fogDimAlpha);
    fillAll(fog, dimFeather, theme.fogDimColor, theme.fogDimFeatherAlpha);
    fillAll(fog, feather, theme.fogHiddenColor, theme.fogFeatherAlpha);
  }

  // Drag ghost: same look as a unit, larger and see-through; drawn above everything.
  const ghost = new Container();
  const ghostBody = new Graphics();
  // Owner layer first, art on top (see createArtObject)
  const ghostAccent = new Sprite();
  const ghostArt = new Sprite();
  let ghostText: Text | null = null;
  let ghostKey = '';
  ghost.addChild(ghostBody, ghostAccent, ghostArt);
  ghost.visible = false;
  ghost.alpha = theme.dragGhostAlpha;
  ghost.scale.set(theme.dragGhostScale);

  return {
    units,
    fog,
    attackShapes,
    attackLabels,
    ghost,
    setGhost(unit, x = 0, y = 0) {
      if (!unit) {
        ghost.visible = false;
        return;
      }
      const color = lastState ? playerColorOf(lastState, unit.owner) : theme.playerColors[0];
      const key = `${unit.type}:${unit.owner}:${color}`;
      if (key !== ghostKey) {
        ghostKey = key;
        const asset = art.units[unit.type];
        const radius = hexSize * theme.unitRadiusFactor;
        ghostBody.clear();
        if (drawsOwnerDisc(artModeOf(asset))) {
          ghostBody
            .circle(0, 0, radius)
            .fill({ color })
            .stroke({ color: theme.unitRimColor, width: theme.unitRimWidth });
        }
        ghostText?.destroy();
        ghostText = null;
        ghostArt.visible = false;
        ghostAccent.visible = false;
        if (asset) {
          // Same shared textures as the unit on the map
          setArtLayer(ghostArt, asset, asset.art).visible = true;
          if (asset.accent) {
            setArtLayer(ghostAccent, asset, asset.accent).visible = true;
            ghostAccent.tint = color;
          }
        } else {
          ghostText = new Text({
            text: UNITS[unit.type as UnitId].icon,
            style: { fontSize: hexSize * theme.unitIconSizeFactor, fontFamily: theme.fontFamily },
            resolution: 2,
          });
          ghostText.anchor.set(0.5);
          ghost.addChild(ghostText);
        }
      }
      ghost.position.set(x, y);
      ghost.visible = true;
    },
    setRevealAll(value) {
      revealAll = value;
      fogSig = '';
    },
    update(state, viewer) {
      lastState = state;
      if (revealAll) {
        drawUnits(state, viewer, null);
        fog.clear();
        puffLayer.children.forEach((c) => (c.visible = false));
        puffRadii = new Float32Array(0);
        fogSig = '';
        return;
      }
      const visible = visibleTiles(state, viewer);
      drawUnits(state, viewer, visible);
      drawFog(state, viewer, visible);
    },
    setAttackTargets(targets) {
      attackShapes.clear();
      for (const t of attackLabels.removeChildren()) t.destroy({ children: true });
      for (const { hex, label } of targets) {
        attackShapes
          .poly(flatCorners(hex))
          .fill({ color: theme.attackColor, alpha: theme.attackFillAlpha })
          .stroke({ color: theme.attackColor, width: theme.attackWidth, join: 'round' });
        // The expected result in a dark red pill at the top of the tile (readable at any zoom).
        const text = new Text({
          text: label,
          style: {
            fontSize: hexSize * theme.attackLabelSizeFactor,
            fontWeight: 'bold',
            fill: theme.attackLabelColor,
            fontFamily: theme.fontFamily,
          },
          resolution: 2,
        });
        text.anchor.set(0.5);
        const c = hexToPixel(hex, hexSize);
        const cy = c.y - hexSize * theme.attackLabelOffsetFactor;
        const padX = hexSize * theme.attackLabelPadXFactor;
        const padY = hexSize * theme.attackLabelPadYFactor;
        const w = text.width + padX * 2;
        const h = text.height + padY * 2;
        text.position.set(c.x, cy);
        const pill = new Graphics()
          .roundRect(c.x - w / 2, cy - h / 2, w, h, h / 2)
          .fill({ color: theme.attackLabelBackColor, alpha: theme.attackLabelBackAlpha })
          .stroke({ color: theme.attackLabelRimColor, width: 1.5, alpha: 0.9 });
        const group = new Container();
        group.addChild(pill, text);
        attackLabels.addChild(group);
      }
    },
  };
}
