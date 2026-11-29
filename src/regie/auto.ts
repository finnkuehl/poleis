// Automatic playback (`&auto=1`) for looking at a clip by hand.
// This is the ONLY place in src/regie/ that uses a real timer; the picture itself never
// depends on it (every frame is still produced by step()).

/** Calls `step` once per frame duration; skips a tick while the previous step still runs. */
export function startAuto(fps: number, step: () => Promise<void>, isFinished: () => boolean): void {
  let running = false;
  const timer = window.setInterval(() => {
    if (isFinished()) {
      window.clearInterval(timer);
      return;
    }
    if (running) return;
    running = true;
    step()
      .catch(() => window.clearInterval(timer))
      .finally(() => {
        running = false;
      });
  }, 1000 / fps);
}
