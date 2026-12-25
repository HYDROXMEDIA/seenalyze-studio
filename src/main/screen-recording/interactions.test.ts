import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";

// No real input hook or screen is touched: the recorder only needs a pointer position.
mock.module("electron", () => ({ app: { getPath: () => "" }, screen: { getCursorScreenPoint: () => ({ x: 50, y: 50 }) } }));
mock.module("../input-hook", () => ({ acquireInputHook: () => {}, releaseInputHook: () => {}, uIOhook: { on: () => {}, off: () => {} } }));

let InteractionRecorder: typeof import("./interactions").InteractionRecorder;
beforeAll(async () => {
  ({ InteractionRecorder } = await import("./interactions"));
});

let stop = () => {};
afterEach(() => stop());

describe("camera bubble during a recording", () => {
  for (const external of [false, true]) {
    test(external ? "is followed when the native recorder reports input" : "is followed while the app samples the pointer", async () => {
      let x = 0.1;
      const recorder = new InteractionRecorder({ x: 0, y: 0, width: 100, height: 100 }, () => {}, () => ({ x, y: 0.2, size: 0.25 }));
      stop = () => recorder.stop();
      recorder.begin(external);
      await Bun.sleep(60);
      x = 0.6;
      await Bun.sleep(60);
      const log = (recorder as unknown as { log: { cameraLayouts?: number[][]; moves: number[][] } }).log;
      expect(log.cameraLayouts?.map((row) => row[1])).toEqual([0.1, 0.6]);
      expect(log.moves.length).toBe(external ? 0 : 1);
    });
  }
});
