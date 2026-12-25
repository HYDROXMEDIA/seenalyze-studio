// Fails a packaged build that would ship without the public sign-in configuration: without it
// "Connect YouTube / Twitch" cannot work in the installed app. Runs before every dist build and again
// as electron-builder's beforePack hook. Values are never printed.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "config", "studio.config.json");
/** Public values only: everything in this file is readable by whoever installs the app. */
const REQUIRED = ["twitchClientId", "youtubeClientId", "youtubeClientSecret"];
const OPTIONAL = ["seenalyzeOrigin"];
const PRODUCTION_ORIGIN = "https://seenalyzeai.com";

/** Why this configuration must not be shipped, as sentences; empty when it can. */
export function releaseConfigProblems(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) return ["it is not a JSON object"];
  const problems = REQUIRED.filter((key) => typeof config[key] !== "string" || !config[key].trim()).map((key) => `${key} is missing`);
  const unknown = Object.keys(config).filter((key) => !REQUIRED.includes(key) && !OPTIONAL.includes(key));
  if (unknown.length > 0) problems.push(`it holds settings that must not ship: ${unknown.join(", ")}`);
  if (config.seenalyzeOrigin !== undefined && config.seenalyzeOrigin !== PRODUCTION_ORIGIN) problems.push(`seenalyzeOrigin must be ${PRODUCTION_ORIGIN} or left out`);
  return problems;
}

export default function checkReleaseConfig() {
  let config;
  try {
    config = JSON.parse(readFileSync(FILE, "utf8"));
  } catch (error) {
    // The parser's message can quote the file, so only the kind of failure is shown.
    throw new Error(`config/studio.config.json could not be read (${error.code ?? error.name}). Copy config/studio.config.example.json and fill it in.`, { cause: error });
  }
  const problems = releaseConfigProblems(config);
  if (problems.length > 0) throw new Error(`config/studio.config.json cannot be shipped: ${problems.join("; ")}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    checkReleaseConfig();
  } catch (error) {
    console.error(`check-release-config: ${error.message}`);
    process.exit(1);
  }
}
