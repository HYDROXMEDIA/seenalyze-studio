// "Send to Clipper": asks the system to open a finished recording with Seenalyze
// Clipper. The file is always passed as its own argument, never through a shell.

import { execFile, spawn } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const APP_NAME = "Seenalyze Clipper";
/** Written by Clipper's Windows installer; it names the program even in a folder the user chose. */
const WINDOWS_COMMAND_KEY = "Registry::HKEY_CURRENT_USER\\Software\\Classes\\SeenalyzeClipper.Video\\shell\\open\\command";
/**
 * Prints the key's default value as base64 of its UTF-8 bytes, or nothing without the key. reg.exe prints in
 * the console's code page, which garbles a folder such as "Donát".
 */
const WINDOWS_COMMAND_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  `$key = '${WINDOWS_COMMAND_KEY}'`,
  "if (Test-Path -LiteralPath $key) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string](Get-Item -LiteralPath $key).GetValue(''))) }",
].join("; ");

export type ClipperResult = "opened" | "not-installed";

export interface ClipperSystem {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  home: string;
  isFile(file: string): boolean;
  list(folder: string): string[];
  /** Runs a program to its end and resolves with what it printed; rejects when it fails. */
  run(program: string, args: string[]): Promise<string>;
  /** Starts a program that keeps running after the studio quits. */
  start(program: string, args: string[]): Promise<void>;
}

const SYSTEM: ClipperSystem = {
  platform: process.platform,
  env: process.env,
  home: os.homedir(),
  isFile: (file) => statSync(file, { throwIfNoEntry: false })?.isFile() ?? false,
  list: (folder) => (statSync(folder, { throwIfNoEntry: false })?.isDirectory() ? readdirSync(folder) : []),
  run: (program, args) =>
    new Promise((resolve, reject) => {
      execFile(program, args, { timeout: 20_000, windowsHide: true }, (error, stdout, stderr) => {
        if (error) reject(Object.assign(error, { stderr: String(stderr) }));
        else resolve(String(stdout));
      });
    }),
  start: (program, args) =>
    new Promise((resolve, reject) => {
      const child = spawn(program, args, { detached: true, stdio: "ignore" });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    }),
};

/** Opens `file` with Clipper. Rejects when Clipper is there but could not be started. */
export async function openInClipper(file: string, system: ClipperSystem = SYSTEM): Promise<ClipperResult> {
  if (system.platform === "darwin") {
    try {
      await system.run("/usr/bin/open", ["-a", APP_NAME, file]);
      return "opened";
    } catch (error) {
      const stderr = (error as { stderr?: unknown }).stderr;
      if (typeof stderr === "string" && stderr.includes("Unable to find application")) return "not-installed";
      throw error;
    }
  }
  const program = system.platform === "win32" ? await windowsProgram(system) : linuxProgram(system);
  if (program === null) return "not-installed";
  await system.start(program, [file]);
  return "opened";
}

async function windowsProgram(system: ClipperSystem): Promise<string | null> {
  const local = system.env.LOCALAPPDATA;
  const usual = local ? path.win32.join(local, "Programs", APP_NAME, `${APP_NAME}.exe`) : null;
  if (usual !== null && system.isFile(usual)) return usual;
  const powershell = path.win32.join(system.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const output = await system.run(powershell, ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_COMMAND_SCRIPT]);
  const command = Buffer.from(output.trim(), "base64").toString("utf8");
  const registered = /^"([^"]+\.exe)"/iu.exec(command)?.[1];
  // An uninstall can leave the key behind.
  return registered !== undefined && system.isFile(registered) ? registered : null;
}

/** Clipper ships as an AppImage on Linux: found by its command name, or in ~/Applications. */
function linuxProgram(system: ClipperSystem): string | null {
  for (const folder of (system.env.PATH ?? "").split(":").filter(Boolean)) {
    const candidate = path.posix.join(folder, "seenalyze-clipper");
    if (system.isFile(candidate)) return candidate;
  }
  const applications = path.posix.join(system.home, "Applications");
  const image = system.list(applications).filter((name) => /^seenalyze[-_ ]clipper.*\.appimage$/iu.test(name)).sort().at(-1);
  return image === undefined ? null : path.posix.join(applications, image);
}
