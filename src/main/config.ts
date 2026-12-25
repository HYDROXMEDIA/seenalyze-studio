// Public app configuration (OAuth client identifiers). The file is
// maintainer-filled and gitignored; see config/studio.config.example.json.
// Values are read in the main process only and never sent to the renderer.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";

interface StudioConfig {
  twitchClientId?: string;
  youtubeClientId?: string;
  /** Google "Desktop app" clients issue a non-confidential secret that the token endpoint still expects. */
  youtubeClientSecret?: string;
  /** SEENALYZE dashboard address for account sign-in and the overlay designer. */
  seenalyzeOrigin?: string;
}

let cached: StudioConfig | null = null;

export function studioConfig(): StudioConfig {
  if (cached) return cached;
  const candidates = [
    path.join(app.getPath("userData"), "studio.config.json"),
    path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), "config", "studio.config.json"),
  ];
  const file = candidates.find((candidate) => existsSync(candidate));
  cached = file ? readConfig(file) : {};
  return cached;
}

/** A damaged file leaves the platforms "not set up", which the interface explains, instead of failing every call. */
function readConfig(file: string): StudioConfig {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as StudioConfig;
    console.error("[config] the app configuration is not an object", file);
  } catch (error) {
    // The parser's message can quote the file, which holds client credentials.
    console.error("[config] could not read the app configuration", file, error instanceof Error ? error.name : "unknown error");
  }
  return {};
}
