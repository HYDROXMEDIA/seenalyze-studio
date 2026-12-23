import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { AppUpdater } from "electron-updater";
import { AppUpdates } from "./updates";

function fakeUpdater(check: (emitter: EventEmitter) => Promise<void>) {
  const emitter = new EventEmitter();
  let installed = 0;
  const updater = Object.assign(emitter, { checkForUpdates: () => check(emitter), quitAndInstall: () => void installed++ });
  return { updater: updater as unknown as AppUpdater, installs: () => installed };
}

describe("app updates", () => {
  test("an unpackaged build says updates are unsupported and never checks", async () => {
    const updates = new AppUpdates(null, "1.0.0", () => {});
    await updates.check();
    expect(updates.snapshot().status).toBe("unsupported");
  });

  test("a found version downloads, becomes ready and installs only then", async () => {
    const fake = fakeUpdater(async (emitter) => void emitter.emit("update-available", { version: "1.1.0" }));
    const updates = new AppUpdates(fake.updater, "1.0.0", () => {});
    await updates.check();
    expect(updates.snapshot()).toMatchObject({ status: "downloading", version: "1.1.0" });
    updates.install();
    expect(fake.installs()).toBe(0);
    (fake.updater as unknown as EventEmitter).emit("update-downloaded", { version: "1.1.0" });
    updates.install();
    expect(fake.installs()).toBe(1);
  });

  test("a failed or hung check ends in a visible error that can be retried", async () => {
    const failing = new AppUpdates(fakeUpdater(() => Promise.reject(new Error("offline"))).updater, "1.0.0", () => {});
    await failing.check();
    expect(failing.snapshot().status).toBe("error");

    const hung = new AppUpdates(fakeUpdater(() => new Promise((resolve) => setTimeout(resolve, 30))).updater, "1.0.0", () => {}, 5);
    await hung.check();
    expect(hung.snapshot().status).toBe("error");
  });
});
