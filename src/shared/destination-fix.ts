import type { ConnectionMode } from "./types";

/** What gets a failed destination going again, offered where the failure is shown. */
export type DestinationFix = "reconnect" | "edit" | "streamInfo" | "retry";

const SIGN_IN_ERRORS = new Set(["errors.codes.account-signed-out", "errors.codes.twitch-scope-missing"]);
const SETTINGS_ERRORS = new Set([
  "errors.codes.stream-key-missing",
  "errors.codes.invalid-server",
  "errors.output.invalidStream",
  "errors.output.badPath",
]);

/** True when connecting the account again clears the error. */
export function isSignInError(errorKey: string | undefined): boolean {
  return errorKey !== undefined && SIGN_IN_ERRORS.has(errorKey);
}

export function destinationFix(errorKey: string | undefined, mode: ConnectionMode): DestinationFix | null {
  // Nothing in this build can fix a missing sign-in setup.
  if (errorKey?.endsWith("-not-configured")) return null;
  if (mode === "account" && isSignInError(errorKey)) return "reconnect";
  if (mode === "account" && errorKey === "errors.codes.youtube-broadcast-missing") return "streamInfo";
  if (mode === "manual" && errorKey !== undefined && SETTINGS_ERRORS.has(errorKey)) return "edit";
  return "retry";
}
