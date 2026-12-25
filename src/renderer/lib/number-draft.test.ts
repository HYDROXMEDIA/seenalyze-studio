import { describe, expect, test } from "bun:test";
import { clampNumber, inRange, typedNumber } from "./number-draft";

describe("numbers typed in a field", () => {
  test("an empty or unfinished entry is not zero", () => {
    expect(typedNumber("")).toBeNull();
    expect(typedNumber("  ")).toBeNull();
    expect(typedNumber("-")).toBeNull();
    expect(typedNumber("0")).toBe(0);
  });

  test("whole-number fields round what is typed", () => {
    expect(typedNumber("12.6", { integer: true })).toBe(13);
    expect(typedNumber("-12.5")).toBe(-12.5);
  });

  test("a value out of range is recognised and brought back into range", () => {
    expect(inRange(6, { min: 500, max: 8000 })).toBe(false);
    expect(inRange(6000, { min: 500, max: 8000 })).toBe(true);
    expect(inRange(-5, {})).toBe(true);
    expect(clampNumber(6, { min: 500, max: 8000 })).toBe(500);
    expect(clampNumber(9000, { min: 500, max: 8000 })).toBe(8000);
  });
});
