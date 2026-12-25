import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { AppUpdater } from "electron-updater";
import { AppUpdates, installAfterShutdown } from "./updates";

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

  test("with automatic downloads off a found version waits, and downloads when asked", async () => {
    const fake = fakeUpdater(async (emitter) => void emitter.emit("update-available", { version: "1.1.0" }));
    let downloads = 0;
    const saved: boolean[] = [];
    Object.assign(fake.updater, { downloadUpdate: async () => void (downloads += 1) });
    const updates = new AppUpdates(fake.updater, "1.0.0", () => {}, undefined, { read: () => false, write: (automatic) => void saved.push(automatic) });
    await updates.check();
    expect(updates.snapshot()).toMatchObject({ status: "available", version: "1.1.0", automatic: false });
    expect(fake.updater.autoDownload).toBe(false);
    await updates.download();
    expect(downloads).toBe(1);
    updates.setAutomatic(true);
    expect(saved).toEqual([true]);
  });

  test("a found version downloads, becomes ready and installs only then", async () => {
    const fake = fakeUpdater(async (emitter) => void emitter.emit("update-available", { version: "1.1.0" }));
    const updates = new AppUpdates(fake.updater, "1.0.0", () => {});
    await updates.check();
    expect(updates.snapshot()).toMatchObject({ status: "downloading", version: "1.1.0" });
    expect(updates.beginInstall()).toBe(false);
    expect(updates.install()).toBe(false);
    expect(fake.installs()).toBe(0);
    (fake.updater as unknown as EventEmitter).emit("update-downloaded", { version: "1.1.0" });
    expect(updates.beginInstall()).toBe(true);
    expect(updates.snapshot().status).toBe("installing");
    expect(updates.install()).toBe(true);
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

  test("installs only after the shutdown has finished", async () => {
    const steps: string[] = [];
    await installAfterShutdown(
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        steps.push("shut down");
      },
      () => steps.push("install") > 0,
      () => steps.push("restart"),
    );
    expect(steps).toEqual(["shut down", "install"]);
  });

  test("an install that fails or never closes the app restarts it", async () => {
    let restarts = 0;
    const restart = () => void restarts++;
    await installAfterShutdown(async () => {}, () => false, restart);
    await installAfterShutdown(async () => {}, () => { throw new Error("spawn failed"); }, restart);
    expect(restarts).toBe(2);
    await installAfterShutdown(async () => {}, () => true, restart, 5);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(restarts).toBe(3);
  });
});
