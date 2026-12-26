import { describe, expect, test } from "bun:test";
import { hasRecordingSpace, LowDiskGuard, MIN_RECORDING_FREE_BYTES } from "./recording-space";

const space = (freeBytes: number) => async () => ({ freeBytes });

describe("recording disk space", () => {
  test("refuses a nearly full drive, not one that cannot be measured", async () => {
    expect(await hasRecordingSpace("/x", space(MIN_RECORDING_FREE_BYTES - 1))).toBe(false);
    expect(await hasRecordingSpace("/x", space(MIN_RECORDING_FREE_BYTES))).toBe(true);
    expect(await hasRecordingSpace("/x", async () => Promise.reject(new Error("unmounted")))).toBe(true);
  });

  test("stops a running recording once, and tries again after a failed stop", async () => {
    let time = 0;
    let free = MIN_RECORDING_FREE_BYTES * 2;
    const guard = new LowDiskGuard(async () => ({ freeBytes: free }), () => time);
    let stops = 0;
    let fail = true;
    const stop = async () => {
      stops += 1;
      if (fail) throw new Error("engine busy");
    };
    const check = async () => {
      time += 5000;
      await guard.check("/x", { active: true, startedAt: 1 }, stop);
    };
    await check();
    expect(stops).toBe(0);
    free = 0;
    await guard.check("/x", { active: false }, stop);
    await check();
    fail = false;
    await check();
    await check();
    expect(stops).toBe(2);
  });
});

describe("room for an export", () => {
  test("a large video needs at least its own size free", async () => {
    const space = async () => ({ freeBytes: 3 * MIN_RECORDING_FREE_BYTES });
    expect(await hasRecordingSpace("/x", space, 2 * MIN_RECORDING_FREE_BYTES)).toBe(true);
    expect(await hasRecordingSpace("/x", space, 4 * MIN_RECORDING_FREE_BYTES)).toBe(false);
  });
});
