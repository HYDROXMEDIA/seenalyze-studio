// Checks the custom Windows installer (build/installer.nsh) without Windows: every string exists in
// every installer language, every display scale has complete art at the sizes the layout uses, the
// check box animation and progress bar stay safe, and installs stay per-user.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..", "..");
const script = readFileSync(path.join(root, "build", "installer.nsh"), "utf8");
const builderConfig = readFileSync(path.join(root, "electron-builder.yml"), "utf8");
// electron-builder language code -> the NSIS language constant the strings use.
const NSIS_NAMES: Record<string, string> = {
  en_US: "ENGLISH",
  hu_HU: "HUNGARIAN",
  de_DE: "GERMAN",
  cs_CZ: "CZECH",
  es_ES: "SPANISHINTERNATIONAL",
  pt_BR: "PORTUGUESEBR",
  hr_HR: "CROATIAN",
};

// The installer is DPI-aware and copies one art folder per display scale; every folder it can
// pick must hold every picture it loads, at that scale's size, as a 24-bit BMP LoadImage reads.
const art = path.join(root, "build", "installer");
const listed = (/!define ST_ART_FILES "([^"]+)"/u.exec(script)?.[1] ?? "").split(" ");
const picked = [...script.matchAll(/StrCpy \$stScale (\d+)\s+!insertmacro stArtScale (\d+)/gu)];
function bmpSize(file: string): [number, number] {
  const data = readFileSync(file);
  expect(data.toString("latin1", 0, 2)).toBe("BM");
  expect(data.readUInt16LE(28), `${file} is not 24-bit`).toBe(24);
  expect(data.readUInt32LE(30), `${file} is compressed`).toBe(0);
  return [data.readInt32LE(18), Math.abs(data.readInt32LE(22))];
}
function functionBody(name: string): string {
  const body = new RegExp(`Function ${name}([\\s\\S]*?)FunctionEnd`, "u").exec(script)?.[1];
  if (body === undefined) throw new Error(`${name} is missing from build/installer.nsh`);
  return body;
}

function installerLanguages(): string[] {
  const block = /installerLanguages:\n((?:\s+- \w+\n)+)/u.exec(builderConfig);
  if (!block) throw new Error("nsis.installerLanguages is missing from electron-builder.yml");
  return [...block[1].matchAll(/- (\w+)/gu)].map((match) => match[1]);
}

describe("Windows installer script", () => {
  test("has every string in every installer language", () => {
    const keys = new Set([...script.matchAll(/LangString (STUDIO_\w+) /gu)].map((match) => match[1]));
    expect(keys.size).toBeGreaterThan(0);
    const languages = installerLanguages();
    expect(languages).toContain("en_US");
    for (const code of languages) {
      const name = NSIS_NAMES[code];
      expect(name, `${code} has no NSIS language name in this test`).toBeDefined();
      for (const key of keys) {
        expect(script, `${key} is missing for ${code}`).toMatch(new RegExp(`LangString ${key} \\$\\{LANG_${name}\\} "[^"]+"`, "u"));
      }
    }
  });

  test("defines every string it uses", () => {
    const defined = new Set([...script.matchAll(/LangString (STUDIO_\w+) /gu)].map((match) => match[1]));
    for (const used of script.matchAll(/\$\((STUDIO_\w+)\)/gu)) expect(defined.has(used[1]), `${used[1]} is used but not defined`).toBe(true);
  });

  test("is DPI-aware and picks a scale whose art folder is complete", () => {
    expect(script).toMatch(/^\s*ManifestDPIAware true/mu);
    expect(picked.length).toBeGreaterThanOrEqual(4);
    for (const [, layout, art] of picked) expect(layout, "layout and art use the same scale").toBe(art);
    const extracted = [...(/!macro stArtScale SCALE([\s\S]*?)!macroend/u.exec(script)?.[1] ?? "").matchAll(/stArtFile \$\{SCALE\} (\S+)/gu)].map((m) => m[1]);
    expect([...extracted].sort(), "stArtScale copies exactly ST_ART_FILES").toEqual([...listed].sort());
    const loaded = [...script.matchAll(/!insertmacro stLoad \S+ (\S+)/gu)].map((m) => m[1]);
    expect([...loaded].sort(), "every copied picture is loaded").toEqual([...listed].sort());
    for (const [, scale] of picked) expect(readdirSync(path.join(art, scale)).sort(), `folder ${scale}`).toEqual([...listed].sort());
  });

  test("every picture has the size the layout expects at its scale", () => {
    const px = (value: number, scale: number) => Math.floor((value * scale) / 100);
    for (const [, scaleText] of picked) {
      const scale = Number(scaleText);
      const at = (name: string) => bmpSize(path.join(art, scaleText, name));
      expect(at("hero.bmp")).toEqual([px(500, scale), px(160, scale)]);
      for (const name of listed) {
        const shape = /-(\d+)x(\d+)\.bmp$/u.exec(name);
        if (shape) expect(at(name), `${scale}/${name}`).toEqual([px(Number(shape[1]), scale), px(Number(shape[2]), scale)]);
      }
      const bar = px(10, scale);
      expect(at("cap-left.bmp")).toEqual([Math.floor(bar / 2), bar]);
      expect(at("cap-right.bmp")).toEqual([Math.floor(bar / 2), bar]);
      for (let frame = 0; frame <= 6; frame++) expect(at(`check-${frame}.bmp`)).toEqual([px(18, scale), px(18, scale)]);
    }
  });

  test("buttons and the field use pictures whose size matches their layout, with no region rounding", () => {
    // stButton X Y W H TEXT $bitmap ... and stImage X Y W H $bitmap name the size twice: in the
    // layout and in the loaded file name; they must agree.
    const fileOf = Object.fromEntries([...script.matchAll(/!insertmacro stLoad (\S+) (\S+)/gu)].map((m) => [m[1], m[2]]));
    const uses = [...script.matchAll(/!insertmacro (?:stButton|stImage) \d+ \d+ (\d+) (\d+) (?:\S+ )?(\$stBmp\w+)/gu)];
    expect(uses.length).toBe(6);
    for (const [, w, h, bitmap] of uses) {
      expect(fileOf[bitmap], `${bitmap} is never loaded`).toBeDefined();
      expect(fileOf[bitmap].endsWith(`-${w}x${h}.bmp`), `${bitmap} (${fileOf[bitmap]}) is drawn at ${w}x${h}`).toBe(true);
    }
    // Window-region rounding has aliased (jagged) edges.
    // The only region is the straight clip that hides the progress bar's 1 px inner margin.
    expect(script).not.toMatch(/CreateRoundRectRgn/u);
    expect(script.match(/user32::SetWindowRgn/gu)).toHaveLength(1);
  });

  test("check boxes stay real check boxes and animate only on the Options page", () => {
    expect(script).toMatch(/\$\{NSD_CreateCheckbox\}/u);
    expect(script).toMatch(/BM_CLICK/u);
    // nsDialogs timers take a function address (a bare name compiles but never runs).
    const timers = [...script.matchAll(/GetFunctionAddress (\$\w+) (\w+)\s+nsDialogs::(Create|Kill)Timer (\$\w+)/gu)];
    expect(timers.length).toBeGreaterThanOrEqual(3);
    for (const [, from, name, , to] of timers) expect(from === to && (name === "stCheckTick" || name === "stDoneWait")).toBe(true);
    expect(script).not.toMatch(/nsDialogs::(Create|Kill)Timer [a-zA-Z]/u);
    expect(functionBody("stOptionsSave")).toMatch(/nsDialogs::KillTimer \$R9/u);
    expect(functionBody("stInstShow")).not.toMatch(/Timer/u);
  });

  test("the progress bar is smooth and borderless, with drawn rounded ends", () => {
    const show = functionBody("stInstShow");
    expect(show).toMatch(/IntOp \$R2 \$R2 \| 0x1\b/u);
    expect(show).toMatch(/0xFF7FFFFF/u);
    expect(show).toMatch(/0xFFFDFDFF/u);
    expect(show).toMatch(/stBmpCapLeft[\s\S]*stBmpCapRight/u);
  });

  test("installs per-user without an administrator prompt, always inside an app folder", () => {
    expect(builderConfig).toMatch(/perMachine: false/u);
    expect(script).toMatch(/isForceCurrentInstall "1"/u);
    expect(script).toMatch(/StrCpy \$INSTDIR "\$INSTDIR\\\$\{APP_FILENAME\}"/u);
    expect(script).not.toMatch(/RequestExecutionLevel admin/u);
  });
});
