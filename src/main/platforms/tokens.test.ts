import { describe, expect, mock, test } from "bun:test";

const secrets = new Map<string, string>();

mock.module("../secrets", () => ({
  secretNames: { token: (id: string) => `token:${id}` },
  getSecret: (name: string) => secrets.get(name) ?? null,
  setSecret: (name: string, value: string) => void secrets.set(name, value),
  deleteSecret: (name: string) => void secrets.delete(name),
}));

const { forgetToken, validAccessToken } = await import("./tokens");

describe("token refresh", () => {
  test("a refresh that was still running does not bring a removed account's sign-in back", async () => {
    secrets.set("token:one", JSON.stringify({ accessToken: "old", refreshToken: "refresh", expiresAt: 0 }));
    let answer: () => void = () => undefined;
    const pending = validAccessToken(
      "one",
      () =>
        new Promise((resolve) => {
          answer = () => resolve({ access_token: "new", refresh_token: "newer" });
        }),
    ).catch((error: unknown) => (error instanceof Error ? error.message : "unknown"));
    forgetToken("one");
    answer();
    expect(await pending).toBe("account-signed-out");
    expect(secrets.has("token:one")).toBe(false);
  });
});
