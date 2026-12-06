// Protects the End turn button from queued taps. While the AI civilizations play, the page is
// busy; quick taps pile up in the browser and would all arrive right after the turn has finished,
// ending several turns. A tap that was made BEFORE the last turn finished is stale and ignored.

/**
 * `tapTime` = `event.timeStamp` of the click (when the finger touched, same clock as
 * `performance.now()`), `turnFinishedAt` = `performance.now()` when the last turn was done
 * (null = no turn yet). A tap at or before that moment must not end another turn.
 */
export function isStaleEndTurnTap(tapTime: number, turnFinishedAt: number | null): boolean {
  return turnFinishedAt !== null && tapTime <= turnFinishedAt;
}
