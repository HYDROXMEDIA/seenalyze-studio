import { describe, expect, mock, test } from "bun:test";
import { inspect } from "node:util";

mock.module("electron", () => ({ app: {} }));
const { redact } = await import("./log");

describe("redact", () => {
  test("hides credentials in JSON, addresses and headers", () => {
    const text = redact('{"streamKey":"abc123"} rtmps://host/live/abc123 Bearer abc123 access_token=abc123');
    expect(text).not.toContain("abc123");
  });

  test("hides credentials in a logged object", () => {
    const text = redact(inspect({ accessToken: "abc123", refreshToken: "abc123", streamKey: "abc123", key: "notices.saveFailed" }));
    expect(text).not.toContain("abc123");
    expect(text).toContain("notices.saveFailed");
  });
});
