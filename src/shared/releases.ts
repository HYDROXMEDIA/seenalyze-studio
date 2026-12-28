/**
 * Releases users are told about, newest first. Every release has an entry here and its text in
 * `src/renderer/features/releases/text.json` (see AGENTS.md, "Release notes").
 */
export interface Release {
  version: string;
  date: string;
  /** A 16:9 file beside the text; without it the numbered banner `<version>.png` shows. */
  image?: string;
}

export const RELEASES: readonly Release[] = [{ version: "0.1.3", date: "2026-12-25" }];

export function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * The releases to show on their own after an update. `lastSeen` is null on the first launch with
 * release notes: someone who already used the app gets the newest one, a new user gets nothing.
 */
export function unseenReleases(current: string, lastSeen: string | null, existingUser: boolean, releases: readonly Release[] = RELEASES): Release[] {
  const installed = releases.filter((release) => compareVersions(release.version, current) <= 0);
  if (lastSeen === null) return existingUser ? installed.slice(0, 1) : [];
  return installed.filter((release) => compareVersions(release.version, lastSeen) > 0);
}
