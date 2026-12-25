import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { reloadAfterCrash, reloadDelay } from "./window-recovery";

describe("crashed window recovery", () => {
  test("waits longer while the page keeps crashing, up to a limit", () => {
    expect([0, 1, 2].map(reloadDelay)).toEqual([500, 1000, 2000]);
    expect(reloadDelay(50)).toBe(30_000);
  });

  test("loads the page again after a crash, but not after a normal exit", async () => {
    const realError = console.error;
    console.error = () => undefined;
    try {
      const webContents = new EventEmitter();
      let loads = 0;
      reloadAfterCrash({ webContents, isDestroyed: () => false } as unknown as BrowserWindow, () => void (loads += 1));
      webContents.emit("render-process-gone", {}, { reason: "clean-exit" });
      webContents.emit("render-process-gone", {}, { reason: "crashed" });
      await new Promise((resolve) => setTimeout(resolve, 650));
      expect(loads).toBe(1);
    } finally {
      console.error = realError;
    }
  });
});
