import { describe, expect, test } from "bun:test";
import { openInClipper, type ClipperSystem } from "./clipper";

const FILE = "/videos/My take; $(x) \"1\".mp4";

function system(overrides: Partial<ClipperSystem> & { files?: string[] } = {}) {
  const calls: { program: string; args: string[] }[] = [];
  const started: { program: string; args: string[] }[] = [];
  const value: ClipperSystem = {
    platform: "darwin",
    env: {},
    home: "/home/me",
    isFile: (file) => (overrides.files ?? []).includes(file),
    list: () => [],
    run: async (program, args) => {
      calls.push({ program, args });
      return "";
    },
    start: async (program, args) => {
      started.push({ program, args });
    },
    ...overrides,
  };
  return { value, calls, started };
}

/** What the registry script prints: the key's command as base64 of its UTF-8 bytes. */
const printed = (exe: string) => async () => `${Buffer.from(`"${exe}" "%1"`, "utf8").toString("base64")}\r\n`;

const failure = (extra: Record<string, unknown>) => async () => {
  throw Object.assign(new Error("failed"), extra);
};

describe("openInClipper", () => {
  test("macOS opens by app name with the file as one argument", async () => {
    const { value, calls } = system();
    expect(await openInClipper(FILE, value)).toBe("opened");
    expect(calls).toEqual([{ program: "/usr/bin/open", args: ["-a", "Seenalyze Clipper", FILE] }]);
  });

  test("macOS reports a missing app, and throws any other failure", async () => {
    const missing = system({ run: failure({ stderr: "Unable to find application named 'Seenalyze Clipper'" }) });
    expect(await openInClipper(FILE, missing.value)).toBe("not-installed");
    const broken = system({ run: failure({ stderr: "LSOpenURLsWithRole() failed" }) });
    await expect(openInClipper(FILE, broken.value)).rejects.toThrow("failed");
  });

  test("Windows starts the usual install without asking the registry", async () => {
    const exe = "C:\\Users\\Donát\\AppData\\Local\\Programs\\Seenalyze Clipper\\Seenalyze Clipper.exe";
    const { value, calls, started } = system({ platform: "win32", env: { LOCALAPPDATA: "C:\\Users\\Donát\\AppData\\Local" }, files: [exe] });
    expect(await openInClipper(FILE, value)).toBe("opened");
    expect(calls).toEqual([]);
    expect(started).toEqual([{ program: exe, args: [FILE] }]);
  });

  test("Windows follows the registry to a chosen folder, accents and all", async () => {
    const exe = "D:\\Programok\\Árvíztűrő Donát\\Seenalyze Clipper\\Seenalyze Clipper.exe";
    const { value, started } = system({ platform: "win32", files: [exe], run: printed(exe) });
    expect(await openInClipper(FILE, value)).toBe("opened");
    expect(started[0]?.program).toBe(exe);
  });

  test("Windows without the key, or with a stale one, is not installed; a failed lookup is thrown", async () => {
    expect(await openInClipper(FILE, system({ platform: "win32" }).value)).toBe("not-installed");
    const stale = system({ platform: "win32", run: printed("C:\\gone.exe") });
    expect(await openInClipper(FILE, stale.value)).toBe("not-installed");
    await expect(openInClipper(FILE, system({ platform: "win32", run: failure({ code: 1 }) }).value)).rejects.toThrow("failed");
  });

  test("Linux finds the command or an AppImage", async () => {
    const onPath = system({ platform: "linux", env: { PATH: "/usr/bin" }, files: ["/usr/bin/seenalyze-clipper"] });
    expect(await openInClipper(FILE, onPath.value)).toBe("opened");
    const image = system({ platform: "linux", list: () => ["Seenalyze-Clipper-1.0.0-x86_64.AppImage", "other.AppImage"] });
    expect(await openInClipper(FILE, image.value)).toBe("opened");
    expect(image.started[0]?.program).toBe("/home/me/Applications/Seenalyze-Clipper-1.0.0-x86_64.AppImage");
    expect(await openInClipper(FILE, system({ platform: "linux" }).value)).toBe("not-installed");
  });
});
