import { afterAll, describe, expect, mock, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "studio-recording-data-"));
mock.module("electron", () => ({ app: { getPath: () => root } }));
const { prepareRecordingData, pruneRecordingData, recordingDataDirectory } = await import("./recording-data");

const locked = path.join(root, "locked");

afterAll(() => {
  chmodSync(locked, 0o700);
  rmSync(root, { recursive: true, force: true });
});

describe("pruneRecordingData", () => {
  test("removes only the data of videos that were really deleted", async () => {
    const videos = path.join(root, "videos");
    mkdirSync(videos);
    mkdirSync(locked);
    const kept = path.join(videos, "kept.mp4");
    const deleted = path.join(videos, "deleted.mp4");
    const unreadable = path.join(locked, "unreadable.mp4");
    writeFileSync(kept, "video");
    writeFileSync(unreadable, "video");
    for (const video of [kept, deleted, unreadable]) await prepareRecordingData(video);
    // A folder that may not be searched makes the check fail without saying the video is gone.
    chmodSync(locked, 0o600);

    expect(await pruneRecordingData()).toBe(1);
    expect(existsSync(recordingDataDirectory(deleted))).toBe(false);
    expect(existsSync(recordingDataDirectory(kept))).toBe(true);
    expect(existsSync(recordingDataDirectory(unreadable))).toBe(true);
  });
});
