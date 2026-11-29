// Distribution of game turns over the frames of the clip (pure integer arithmetic).

export interface TurnTarget {
  /** Round the game should have reached. */
  turn: number;
  /** Index (in the player list) of the civilization whose turn comes next within that round. */
  slot: number;
}

/**
 * Where the game should be at the start of `frame`. Frame 0 gives { von, 0 }; the last frame
 * (frame = totalFrames - 1) is shown BEFORE the final step; frame = totalFrames gives
 * { bis + 1, 0 } (all rounds through `bis` played). Rounds are spread evenly, one civilization's
 * turn per "unit".
 */
export function turnTarget(
  frame: number,
  totalFrames: number,
  von: number,
  bis: number,
  civCount: number,
): TurnTarget {
  const rounds = bis - von + 1;
  const units = Math.floor((frame * rounds * civCount) / totalFrames);
  return { turn: von + Math.floor(units / civCount), slot: units % civCount };
}
