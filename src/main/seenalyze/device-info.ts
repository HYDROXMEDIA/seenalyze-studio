/**
 * The system version and computer model sent next to the computer's name, so "Devices and sessions" can tell
 * two computers apart. Looked up once, in the background, and never waited for by a request. No serial number
 * or other hardware id is read into the app.
 */
import { execFile } from "node:child_process";

const OS_MAX_CHARS = 40;
const MODEL_MAX_CHARS = 60;
const LOOKUP_TIMEOUT_MS = 5_000;
/** What firmware says when the maker never filled the field in. */
const PLACEHOLDER = /^(to be filled by o\.?e\.?m\.?|system (manufacturer|product name|version)|default string|not (applicable|specified|available)|o\.?e\.?m\.?|unknown|none|invalid|[0.\s]+)$/i;

export type Run = (file: string, args: string[]) => Promise<string>;

const runFile: Run = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: LOOKUP_TIMEOUT_MS, windowsHide: true, maxBuffer: 256 * 1024 }, (error, stdout) => error ? reject(error) : resolve(String(stdout)));
});

/** "macOS 27.1", "Windows 11", "Linux"; undefined when the system's own version is not known. */
export function osName(platform: string, version: string | undefined): string | undefined {
  if (platform === "linux") return "Linux";
  const parts = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(version ?? "");
  if (!parts) return undefined;
  if (platform === "darwin") return `macOS ${parts[1]}.${parts[2]}`;
  // Windows 11 still calls itself 10.0; only its build number differs.
  if (platform === "win32") return Number(parts[1]) > 10 || Number(parts[3]) >= 22_000 ? "Windows 11" : `Windows ${parts[1]}`;
  return undefined;
}

/** `system_profiler -json`: "MacBook Pro". */
export function macModel(output: string): string | undefined {
  const parsed = JSON.parse(output) as { SPHardwareDataType?: { machine_name?: unknown }[] };
  const name = parsed.SPHardwareDataType?.[0]?.machine_name;
  return typeof name === "string" && name.trim() ? name.trim() : undefined;
}

/** `reg query` of the BIOS key: manufacturer and model. */
export function windowsModel(output: string): string | undefined {
  const value = (name: string) => {
    // Spaces only: an empty value must not take the next line for its own.
    const found = new RegExp(`^ *${name} +REG_SZ +(\\S.*?)\\s*$`, "im").exec(output)?.[1];
    return found && !PLACEHOLDER.test(found) ? found : undefined;
  };
  const maker = value("SystemManufacturer")?.replace(/[\s,]+(inc|corp|corporation|co|ltd|llc|gmbh|computer)\b\.?/gi, "").trim();
  // Lenovo puts a part code in the product name and the readable name in the version.
  const model = (/^lenovo/i.test(maker ?? "") ? value("SystemVersion") : undefined) ?? value("SystemProductName");
  if (!model) return undefined;
  return !maker || model.toLowerCase().startsWith(maker.toLowerCase()) ? model : `${maker} ${model}`;
}

export async function readDeviceModel(platform: string = process.platform, run: Run = runFile): Promise<string | undefined> {
  try {
    // "mini" leaves the serial number and hardware ids out of the report.
    if (platform === "darwin") return macModel(await run("/usr/sbin/system_profiler", ["-detailLevel", "mini", "-json", "SPHardwareDataType"]));
    if (platform === "win32") return windowsModel(await run(`${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\reg.exe`, ["query", "HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS"]));
  } catch (error) {
    // The request still goes out, only without the model.
    console.warn("[device] the computer model could not be read", error instanceof Error ? error.name : "unknown error");
  }
  return undefined;
}

let model: string | undefined;
let lookup: Promise<void> | null = null;

export function loadDeviceModel(): Promise<void> {
  lookup ??= readDeviceModel().then((found) => { model = found; });
  return lookup;
}

// Started with the app, so it is ready by the time anyone signs in. Unit tests run outside Electron and start nothing.
if (process.versions.electron) void loadDeviceModel();

const encoded = (value: string, limit: number) => encodeURIComponent(Array.from(value.replace(/\p{Surrogate}/gu, "")).slice(0, limit).join(""));

/** X-Seenalyze-OS and X-Seenalyze-Model; each is left out while unknown. */
export function deviceInfoHeaders(
  platform: string = process.platform,
  version: string | undefined = (process as { getSystemVersion?: () => string }).getSystemVersion?.(),
  deviceModel: string | undefined = model,
): Record<string, string> {
  const system = osName(platform, version);
  return {
    ...(system ? { "X-Seenalyze-OS": encoded(system, OS_MAX_CHARS) } : {}),
    ...(deviceModel ? { "X-Seenalyze-Model": encoded(deviceModel, MODEL_MAX_CHARS) } : {}),
  };
}
