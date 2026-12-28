import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

import packageJson from "../../package.json";
import text from "../renderer/features/releases/text.json";
import { compareVersions, RELEASES, unseenReleases } from "./releases";

const renderer = path.resolve(import.meta.dir, "../renderer");

describe("release notes", () => {
  test("the version being built has notes, newest first", () => {
    expect(RELEASES[0]?.version).toBe(packageJson.version);
    for (let index = 1; index < RELEASES.length; index += 1) expect(compareVersions(RELEASES[index - 1]!.version, RELEASES[index]!.version)).toBeGreaterThan(0);
  });

  test("every language has text and every release a banner", () => {
    const languages = readdirSync(path.join(renderer, "messages")).filter((name) => name.endsWith(".json"));
    expect(Object.keys(text).sort()).toEqual(languages.map((name) => name.slice(0, -5)).sort());
    for (const entries of Object.values(text)) {
      expect(Object.keys(entries).sort()).toEqual(RELEASES.map((release) => release.version).sort());
      for (const entry of Object.values(entries)) expect(entry.title.trim() && entry.items.length > 0).toBeTruthy();
    }
    for (const release of RELEASES) expect(existsSync(path.join(renderer, "features/releases", release.image ?? `${release.version}.png`))).toBe(true);
  });

  test("shows what arrived since the last seen version", () => {
    const releases = [{ version: "1.0.10", date: "" }, { version: "1.0.9", date: "" }];
    const shown = (current: string, seen: string | null, existing: boolean) => unseenReleases(current, seen, existing, releases).map((release) => release.version);
    expect(shown("1.0.10", "1.0.8", true)).toEqual(["1.0.10", "1.0.9"]);
    expect(shown("1.0.10", "1.0.10", true)).toEqual([]);
    expect(shown("1.0.9", null, true)).toEqual(["1.0.9"]);
    expect(shown("1.0.10", null, false)).toEqual([]);
  });
});
