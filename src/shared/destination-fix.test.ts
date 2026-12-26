import { describe, expect, test } from "bun:test";
import { destinationFix, isSignInError } from "./destination-fix";

describe("destinationFix", () => {
  test("offers reconnect for account sign-in failures only", () => {
    expect(destinationFix("errors.codes.account-signed-out", "account")).toBe("reconnect");
    expect(destinationFix("errors.codes.twitch-scope-missing", "account")).toBe("reconnect");
    expect(destinationFix("errors.codes.account-signed-out", "manual")).toBe("retry");
    expect(isSignInError(undefined)).toBe(false);
  });

  test("opens the settings that are wrong", () => {
    expect(destinationFix("errors.output.invalidStream", "manual")).toBe("edit");
    expect(destinationFix("errors.codes.stream-key-missing", "manual")).toBe("edit");
    expect(destinationFix("errors.codes.youtube-broadcast-missing", "account")).toBe("streamInfo");
  });

  test("retries passing failures and offers nothing this build cannot fix", () => {
    expect(destinationFix("errors.output.disconnected", "account")).toBe("retry");
    expect(destinationFix("errors.output.invalidStream", "account")).toBe("retry");
    expect(destinationFix(undefined, "manual")).toBe("retry");
    expect(destinationFix("errors.codes.youtube-not-configured", "account")).toBeNull();
  });
});
