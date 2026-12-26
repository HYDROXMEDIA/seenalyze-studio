// Atomic JSON persistence in the user data folder. Credentials never go here;
// they live in secrets.ts.

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";

export function dataDir(...segments: string[]): string {
  const dir = path.join(app.getPath("userData"), ...segments);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export interface UnreadableFile {
  /** Where the unreadable file was kept. */
  backup: string;
  /** True when the last good copy took its place. */
  restored: boolean;
}

const movedAside: UnreadableFile[] = [];

/** Unreadable files moved aside since the last call, so the user can be told what happened. */
export function takeMovedAsideFiles(): UnreadableFile[] {
  return movedAside.splice(0);
}

const BACKUP_SUFFIX = ".bak";

function parse(file: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(readFileSync(file, "utf8")) };
  } catch (error) {
    // The message is left out: it can quote the file's content.
    console.error(`[store] ${path.basename(file)} could not be read`, error instanceof Error ? error.name : "");
    return null;
  }
}

function isObject(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A missing file gives `fallback`. An unreadable one, or one `check` rejects, is
 * moved aside (never overwritten) and replaced by the last good copy written with
 * `backup`. Without a good copy, a rejected object is still returned so the
 * caller can keep the parts that are fine.
 */
export function readJson<T>(file: string, fallback: T, check: (value: unknown) => boolean = () => true): T {
  const full = path.join(dataDir(), file);
  if (!existsSync(full)) return fallback;
  const main = parse(full);
  if (main && check(main.value)) return main.value as T;
  const backup = `${full}.corrupt-${Date.now()}`;
  renameSync(full, backup);
  const copy = `${full}${BACKUP_SUFFIX}`;
  const saved = existsSync(copy) ? parse(copy) : null;
  const restored = saved !== null && check(saved.value);
  movedAside.push({ backup, restored });
  const usable = restored ? saved : [main, saved].find((entry) => entry && isObject(entry.value));
  if (!usable) return fallback;
  try {
    // Written back now: quitting before the next save must not look like a new install.
    writeJson(file, usable.value);
  } catch (error) {
    // For example a full drive. The settings are still used; the next save writes them again.
    console.error(`[store] ${file} could not be written back`, error instanceof Error ? error.name : "");
  }
  return usable.value as T;
}

/** `backup` keeps the previous version beside the file for readJson to fall back to. */
export function writeJson(file: string, value: unknown, { backup = false } = {}): void {
  const full = path.join(dataDir(), file);
  const tmp = `${full}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  if (backup && existsSync(full)) {
    try {
      copyFileSync(full, `${full}${BACKUP_SUFFIX}`);
    } catch (error) {
      // The save itself matters more than the spare copy.
      console.warn(`[store] the spare copy of ${file} could not be written`, error instanceof Error ? error.name : "");
    }
  }
  renameSync(tmp, full);
}

/** Coalesces frequent saves into one write per tick window. */
export function debounced(fn: () => void, ms: number): () => void {
  let timer: NodeJS.Timeout | null = null;
  return () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn();
    }, ms);
  };
}

/**
 * Coalesces calls into one run per window. A pending run is never postponed, so a steady stream of calls
 * (a volume fader being dragged) still updates the screen.
 */
export function throttled(fn: () => void, ms: number): () => void {
  let timer: NodeJS.Timeout | null = null;
  return () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      fn();
    }, ms);
  };
}
