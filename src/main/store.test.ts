import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

let root = "";
// Module mocks are shared by the whole test run.
mock.module("electron", () => ({ app: { getPath: () => root } }));
// Other tests replace ./store with a stand-in; the query loads the real one.
const store = (await import(`./store.ts?real=${Date.now()}`)) as typeof import("./store");

const FILE = "studio.json";
const read = (check?: (value: unknown) => boolean) => store.readJson<Record<string, unknown>>(FILE, {}, check);
const usable = (value: unknown) => typeof (value as { bad?: boolean }).bad === "undefined";
const realError = console.error;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "seenalyze-store-"));
  console.error = () => undefined;
  store.takeMovedAsideFiles();
});
afterEach(() => {
  console.error = realError;
  rmSync(root, { recursive: true, force: true });
});

describe("saved settings recovery", () => {
  const twice = () => {
    store.writeJson(FILE, { scenes: 1 }, { backup: true });
    store.writeJson(FILE, { scenes: 2 }, { backup: true });
  };

  test("a truncated file is replaced by the last good copy, on disk too", () => {
    twice();
    writeFileSync(path.join(root, FILE), "");
    expect(read()).toEqual({ scenes: 1 });
    expect(JSON.parse(readFileSync(path.join(root, FILE), "utf8"))).toEqual({ scenes: 1 });
    const [moved] = store.takeMovedAsideFiles();
    expect(moved.restored).toBe(true);
    expect(existsSync(moved.backup)).toBe(true);
  });

  test("a file the caller rejects is replaced by the copy", () => {
    twice();
    writeFileSync(path.join(root, FILE), JSON.stringify({ bad: true }));
    expect(read(usable)).toEqual({ scenes: 1 });
  });

  test("without a good copy a rejected object is still returned and reported as not restored", () => {
    writeFileSync(path.join(root, FILE), JSON.stringify({ bad: true, keys: 1 }));
    expect(read(usable)).toEqual({ bad: true, keys: 1 });
    expect(store.takeMovedAsideFiles()[0].restored).toBe(false);
  });

  test("garbage without a copy gives the fallback", () => {
    writeFileSync(path.join(root, FILE), "{");
    expect(read()).toEqual({});
    expect(store.takeMovedAsideFiles()[0].restored).toBe(false);
  });

  test("no spare copy is kept unless asked for", () => {
    store.writeJson("other.json", { a: 1 });
    store.writeJson("other.json", { a: 2 });
    expect(existsSync(path.join(root, "other.json.bak"))).toBe(false);
  });
});
