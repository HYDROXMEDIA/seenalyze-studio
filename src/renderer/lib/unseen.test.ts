import { describe, expect, test } from "bun:test";
import { addedAfter } from "./unseen";

const list = (...ids: string[]) => ids.map((id) => ({ id }));

describe("new chat messages while scrolled up", () => {
  test("counts what came after the last known message, also when the list stays the same length", () => {
    expect(addedAfter(list("a", "b", "c"), "b")).toBe(1);
    expect(addedAfter(list("b", "c", "d"), "c")).toBe(1);
    expect(addedAfter(list("a", "b"), "b")).toBe(0);
  });

  test("everything is new when the last known message was dropped or there was none", () => {
    expect(addedAfter(list("x", "y"), "gone")).toBe(2);
    expect(addedAfter(list("x"), null)).toBe(1);
    expect(addedAfter([], "a")).toBe(0);
  });
});
