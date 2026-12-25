// A* pathfinding on the hex grid.
// Generic on purpose: the caller decides what a step costs (terrain, roads, ...).
// Used for roads in M2 and for unit movement in M4.

import { distance, hexKey, neighbors, type Hex } from './coords';

export interface PathResult {
  /** All tiles from start to goal, both included. */
  path: Hex[];
  /** Sum of all step costs along the path. */
  cost: number;
}

/** An extra connection besides single steps: over several tiles to a landing tile at once. */
export interface Jump {
  /** The tiles entered, in order (the start tile is not included); the last one is landed on. */
  path: Hex[];
  cost: number;
}

/** `Jump` on a grid of tile indices (`floodGrid`). */
export interface GridJump {
  to: number;
  /** Number of tiles entered. */
  steps: number;
  cost: number;
}

export interface PathOptions {
  /**
   * Lowest cost any single step can have. It scales the heuristic (straight-line distance).
   * Must never be larger than the real cheapest step, otherwise paths may not be optimal.
   * Default 0 = no heuristic (plain Dijkstra), which is always correct, also with 0-cost steps (roads).
   */
  minStepCost?: number;
  /** Do not explore paths that are more expensive than this. */
  maxCost?: number;
  /**
   * Jumps from a tile, besides the steps to its neighbors. The path lists the tiles walked over.
   * Each jump must cost at least `minStepCost` per tile.
   */
  jumps?: (from: Hex) => readonly Jump[];
}

interface HeapEntry {
  hex: Hex;
  g: number;
  h: number;
  f: number;
  /** Insertion counter: makes the order fully deterministic. */
  seq: number;
}

/** Order: lower f first, then lower h, then older entry. */
function isBefore(a: HeapEntry, b: HeapEntry): boolean {
  if (a.f !== b.f) return a.f < b.f;
  if (a.h !== b.h) return a.h < b.h;
  return a.seq < b.seq;
}

/** Small binary min-heap (no dependency needed). */
class MinHeap {
  private items: HeapEntry[] = [];

  get size(): number {
    return this.items.length;
  }

  push(entry: HeapEntry): void {
    const items = this.items;
    items.push(entry);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!isBefore(items[i], items[parent])) break;
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
  }

  pop(): HeapEntry {
    const items = this.items;
    const top = items[0];
    const last = items.pop() as HeapEntry;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let best = i;
        if (l < items.length && isBefore(items[l], items[best])) best = l;
        if (r < items.length && isBefore(items[r], items[best])) best = r;
        if (best === i) break;
        [items[i], items[best]] = [items[best], items[i]];
        i = best;
      }
    }
    return top;
  }
}

/**
 * Cheapest path from `start` to `goal`.
 * `stepCost(from, to)` = cost (>= 0) to enter `to` coming from `from`, or null if `to` cannot be entered.
 * Returns null if the goal cannot be reached (within `maxCost`).
 * Deterministic: same input = same path (ties are broken by a fixed rule).
 */
export function findPath(
  start: Hex,
  goal: Hex,
  stepCost: (from: Hex, to: Hex) => number | null,
  options: PathOptions = {},
): PathResult | null {
  const minStep = options.minStepCost ?? 0;
  const maxCost = options.maxCost ?? Infinity;
  const startKey = hexKey(start);
  const goalKey = hexKey(goal);
  if (startKey === goalKey) return { path: [start], cost: 0 };

  const bestCost = new Map<string, number>([[startKey, 0]]);
  // Per tile: where the way came from and the tiles entered on the way from there.
  const cameFrom = new Map<string, { prev: Hex; over: Hex[] }>();
  const done = new Set<string>();
  const open = new MinHeap();
  let seq = 0;
  const h0 = distance(start, goal) * minStep;
  open.push({ hex: start, g: 0, h: h0, f: h0, seq: seq++ });

  while (open.size > 0) {
    const cur = open.pop();
    const curKey = hexKey(cur.hex);
    // Outdated heap entry (a cheaper way to this tile was found later).
    if (done.has(curKey)) continue;
    done.add(curKey);

    if (curKey === goalKey) {
      const path: Hex[] = [cur.hex];
      let key = curKey;
      while (key !== startKey) {
        const { prev, over } = cameFrom.get(key) as { prev: Hex; over: Hex[] };
        for (let i = over.length - 2; i >= 0; i--) path.push(over[i]);
        path.push(prev);
        key = hexKey(prev);
      }
      path.reverse();
      return { path, cost: cur.g };
    }

    const enter = (next: Hex, step: number, over: Hex[]) => {
      const nextKey = hexKey(next);
      if (done.has(nextKey)) return;
      const g = cur.g + step;
      if (g > maxCost) return;
      const known = bestCost.get(nextKey);
      if (known !== undefined && known <= g) return;
      bestCost.set(nextKey, g);
      cameFrom.set(nextKey, { prev: cur.hex, over });
      const h = distance(next, goal) * minStep;
      open.push({ hex: next, g, h, f: g + h, seq: seq++ });
    };
    for (const next of neighbors(cur.hex)) {
      if (done.has(hexKey(next))) continue;
      const step = stepCost(cur.hex, next);
      if (step !== null) enter(next, step, [next]);
    }
    for (const jump of options.jumps?.(cur.hex) ?? []) {
      enter(jump.path[jump.path.length - 1], jump.cost, jump.path);
    }
  }
  return null;
}

/**
 * The cheapest way from `start` to every tile of a `width` x `height` map (offset coordinates,
 * odd-r; tile index = row * width + col): per tile the cost (Infinity = no way) and the number of
 * steps (among equally cheap ways the fewest). `enter(index)` = cost (>= 0) to enter a tile, or
 * null. One flood instead of one search per goal; plain number arrays keep it fast.
 * `jumps(index)`: extra connections from a tile, see `PathOptions.jumps`.
 */
export function floodGrid(
  width: number,
  height: number,
  start: number,
  enter: (index: number) => number | null,
  jumps?: (index: number) => readonly GridJump[],
): { cost: number[]; steps: number[] } {
  const cost = new Array<number>(width * height).fill(Infinity);
  const steps = new Array<number>(width * height).fill(0);
  const done = new Array<boolean>(width * height).fill(false);
  // Binary min-heap of [cost, steps, index].
  const heap: [number, number, number][] = [];
  const before = (a: number, b: number) =>
    heap[a][0] < heap[b][0] || (heap[a][0] === heap[b][0] && heap[a][1] < heap[b][1]);
  const swap = (a: number, b: number) => {
    const t = heap[a];
    heap[a] = heap[b];
    heap[b] = t;
  };
  const push = (entry: [number, number, number]) => {
    let i = heap.push(entry) - 1;
    while (i > 0 && before(i, (i - 1) >> 1)) {
      swap(i, (i - 1) >> 1);
      i = (i - 1) >> 1;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      for (let i = 0; ;) {
        let best = i;
        if (2 * i + 1 < heap.length && before(2 * i + 1, best)) best = 2 * i + 1;
        if (2 * i + 2 < heap.length && before(2 * i + 2, best)) best = 2 * i + 2;
        if (best === i) break;
        swap(i, best);
        i = best;
      }
    }
    return top;
  };
  cost[start] = 0;
  push([0, 0, start]);
  while (heap.length > 0) {
    const [c, n, index] = pop();
    if (done[index]) continue;
    done[index] = true;
    const col = index % width;
    const row = (index - col) / width;
    const reach = (next: number, total: number, count: number) => {
      if (total > cost[next] || (total === cost[next] && count >= steps[next])) return;
      cost[next] = total;
      steps[next] = count;
      push([total, count, next]);
    };
    const visit = (x: number, y: number) => {
      if (x < 0 || x >= width || y < 0 || y >= height) return;
      const next = y * width + x;
      if (done[next]) return;
      const step = enter(next);
      if (step === null) return;
      reach(next, c + step, n + 1);
    };
    // Odd rows are shifted half a tile to the right (pointy-top, odd-r).
    const shift = row & 1;
    visit(col - 1, row);
    visit(col + 1, row);
    visit(col - 1 + shift, row - 1);
    visit(col + shift, row - 1);
    visit(col - 1 + shift, row + 1);
    visit(col + shift, row + 1);
    for (const jump of jumps?.(index) ?? []) {
      if (!done[jump.to]) reach(jump.to, c + jump.cost, n + jump.steps);
    }
  }
  return { cost, steps };
}

/**
 * All tiles reachable from `start` with a total cost of at most `maxCost` (start not included).
 * `stepCost(from, to)` as in `findPath`. Dijkstra flood; the result is sorted by cost, then by
 * discovery order, so it is deterministic.
 */
export function reachable(
  start: Hex,
  stepCost: (from: Hex, to: Hex) => number | null,
  maxCost: number,
): { hex: Hex; cost: number }[] {
  const startKey = hexKey(start);
  const bestCost = new Map<string, number>([[startKey, 0]]);
  const done = new Set<string>();
  const result: { hex: Hex; cost: number }[] = [];
  const open = new MinHeap();
  let seq = 0;
  open.push({ hex: start, g: 0, h: 0, f: 0, seq: seq++ });
  while (open.size > 0) {
    const cur = open.pop();
    const curKey = hexKey(cur.hex);
    if (done.has(curKey)) continue;
    done.add(curKey);
    if (curKey !== startKey) result.push({ hex: cur.hex, cost: cur.g });
    for (const next of neighbors(cur.hex)) {
      const nextKey = hexKey(next);
      if (done.has(nextKey)) continue;
      const step = stepCost(cur.hex, next);
      if (step === null) continue;
      const g = cur.g + step;
      if (g > maxCost) continue;
      const known = bestCost.get(nextKey);
      if (known !== undefined && known <= g) continue;
      bestCost.set(nextKey, g);
      open.push({ hex: next, g, h: 0, f: g, seq: seq++ });
    }
  }
  return result;
}
