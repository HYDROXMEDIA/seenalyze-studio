import type { BrowserWindow } from "electron";

const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 30_000;
/** A page that lived this long counts as recovered, so its next crash is retried quickly again. */
const STABLE_MS = 60_000;

/** Wait before loading a crashed page again: quick at first, then longer while it keeps crashing. */
export function reloadDelay(attempt: number): number {
  return Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** attempt);
}

/**
 * Loads a window's page again after its process crashed. Streams and recordings
 * run in other processes and carry on, but a blank window has no way to end them.
 */
export function reloadAfterCrash(window: BrowserWindow, load: () => void): void {
  let attempt = 0;
  let crashedAt = 0;
  window.webContents.on("render-process-gone", (_event, details) => {
    if (details.reason === "clean-exit") return;
    const now = Date.now();
    attempt = now - crashedAt > STABLE_MS ? 0 : attempt + 1;
    crashedAt = now;
    const delay = reloadDelay(attempt);
    console.error(`[window] page process ended (${details.reason}); loading it again in ${delay} ms`);
    setTimeout(() => {
      if (!window.isDestroyed()) load();
    }, delay);
  });
}
