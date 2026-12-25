import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { releaseConfigProblems } from "../../scripts/check-release-config.mjs";
import { thirdPartyNotices } from "../../scripts/third-party-notices.mjs";

const ROOT = path.join(import.meta.dir, "..", "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [full] : [];
  });
}

describe("packaged macOS helpers", () => {
  test("every helper the app builds or runs is shipped in the app", () => {
    const config = Bun.YAML.parse(readFileSync(path.join(ROOT, "electron-builder.yml"), "utf8")) as { mac?: { extraResources?: { from?: string; filter?: string[] }[] } };
    const shipped = new Set(config.mac?.extraResources?.find((entry) => entry.from === "bin")?.filter ?? []);
    const built = [...readFileSync(path.join(ROOT, "scripts", "build-native.mjs"), "utf8").matchAll(/output: "([\w-]+)"/gu)].map((match) => match[1]);
    const used = sourceFiles(path.join(ROOT, "src", "main")).flatMap((file) => [...readFileSync(file, "utf8").matchAll(/helperPath\(["']([\w-]+)["']\)/gu)].map((match) => match[1]));
    expect(built.length).toBeGreaterThan(0);
    expect(used.length).toBeGreaterThan(0);
    expect([...new Set([...built, ...used])].filter((name) => !shipped.has(name))).toEqual([]);
  });
});

describe("packaged app hardening", () => {
  test("the app cannot be started as a general Node runtime or with a debugger", () => {
    const config = Bun.YAML.parse(readFileSync(path.join(ROOT, "electron-builder.yml"), "utf8")) as { electronFuses?: Record<string, boolean> };
    expect(config.electronFuses).toEqual({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    });
  });

  test("each sandboxed preload is built without shared chunks, which it could not load", () => {
    expect(readFileSync(path.join(ROOT, "electron.vite.config.ts"), "utf8")).toContain("isolatedEntries: true");
  });
});

describe("what a release ships", () => {
  type Resource = { from?: string; to?: string; filter?: string[] };
  const builder = () => Bun.YAML.parse(readFileSync(path.join(ROOT, "electron-builder.yml"), "utf8")) as { extraResources?: Resource[]; beforePack?: string };

  test("ships the public sign-in configuration and refuses to build without it", () => {
    expect(builder().extraResources?.map((entry) => entry.to)).toContain("config/studio.config.json");
    expect(builder().beforePack).toBe("scripts/check-release-config.mjs");
    const scripts = (JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
    for (const name of ["dist:mac", "dist:win"]) expect(scripts[name]).toContain("node scripts/check-release-config.mjs && ");
  });

  test("a configuration with missing or private settings is not shipped", () => {
    const good = { twitchClientId: "t", youtubeClientId: "y", youtubeClientSecret: "s" };
    expect(releaseConfigProblems(good)).toEqual([]);
    expect(releaseConfigProblems({ ...good, youtubeClientId: "" })).toHaveLength(1);
    expect(releaseConfigProblems({ ...good, serviceKey: "x" })).toHaveLength(1);
    expect(releaseConfigProblems({ ...good, seenalyzeOrigin: "http://localhost:3000" })).toHaveLength(1);
    expect(releaseConfigProblems(null)).toHaveLength(1);
  });

  test("the third-party notices ship and match the installed packages", () => {
    expect(builder().extraResources?.map((entry) => entry.to)).toContain("THIRD_PARTY_NOTICES.txt");
    expect(readFileSync(path.join(ROOT, "THIRD_PARTY_NOTICES.txt"), "utf8")).toBe(thirdPartyNotices());
  });
});
