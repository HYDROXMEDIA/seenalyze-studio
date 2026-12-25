// In-app updates from the public download host. Works signed out: nothing here needs an account.
import type { AppUpdater } from "electron-updater";
import type { UpdateState } from "../shared/updates";

const RECHECK_MS = 4 * 60 * 60 * 1000;
/** A check that answers neither way (a hung connection) still ends in a visible failure. */
const CHECK_TIMEOUT_MS = 60_000;
/** An install that has not closed the app by now is not going to. */
const INSTALL_TIMEOUT_MS = 60_000;

/**
 * Restarts into a downloaded update, shutting the app down first: the updater closes the windows and ends the
 * process on its own, which would otherwise cut the engine off half-way or end the app before the install starts.
 * The app is gone by then, so an install that does not happen restarts it instead of leaving hidden windows behind.
 */
export async function installAfterShutdown(
  shutdown: () => Promise<void>,
  install: () => boolean,
  restart: () => void,
  timeoutMs = INSTALL_TIMEOUT_MS,
): Promise<void> {
  const fail = (reason: unknown) => {
    console.error("[updates] the update was not installed; restarting the app", reason);
    restart();
  };
  try {
    await shutdown();
    if (!install()) return fail("no downloaded update");
    setTimeout(() => fail("the app did not close"), timeoutMs).unref?.();
  } catch (error) {
    fail(error);
  }
}

export class AppUpdates {
  private state: UpdateState;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly updater: AppUpdater | null,
    currentVersion: string,
    private readonly publish: (state: UpdateState) => void,
    private readonly checkTimeoutMs = CHECK_TIMEOUT_MS,
    private readonly preference: { read(): boolean; write(automatic: boolean): void } = { read: () => true, write: () => undefined },
  ) {
    const automatic = preference.read();
    this.state = { status: updater ? "idle" : "unsupported", currentVersion, version: null, percent: null, automatic };
    if (!updater) return;
    updater.autoDownload = automatic;
    updater.autoInstallOnAppQuit = true;
    updater.on("update-available", (info) => this.set({ status: this.state.automatic ? "downloading" : "available", version: info.version, percent: this.state.automatic ? 0 : null }));
    updater.on("update-not-available", () => this.set({ status: "upToDate", version: null, percent: null }));
    updater.on("download-progress", (progress) => this.set({ status: "downloading", percent: Math.round(progress.percent) }));
    updater.on("update-downloaded", (info) => this.set({ status: "ready", version: info.version, percent: null }));
    updater.on("error", (error) => this.fail(error));
  }

  snapshot(): UpdateState {
    return this.state;
  }

  /** Checks now, then every few hours. */
  start(): void {
    if (!this.updater || this.timer) return;
    this.timer = setInterval(() => void this.check(), RECHECK_MS);
    this.timer.unref?.();
    void this.check();
  }

  async check(): Promise<void> {
    if (!this.updater || ["checking", "downloading", "ready", "installing"].includes(this.state.status)) return;
    this.set({ status: "checking", version: null, percent: null });
    const deadline = setTimeout(() => {
      if (this.state.status === "checking") this.fail(new Error("update check timed out"));
    }, this.checkTimeoutMs);
    try {
      await this.updater.checkForUpdates();
    } catch (error) {
      this.fail(error);
    } finally {
      clearTimeout(deadline);
    }
  }

  async download(): Promise<void> {
    if (!this.updater || this.state.status !== "available") return;
    this.set({ status: "downloading", percent: 0 });
    try {
      await this.updater.downloadUpdate();
    } catch (error) {
      this.fail(error);
    }
  }

  /** Saves the choice; an update already waiting starts downloading when it is switched on. */
  setAutomatic(automatic: boolean): void {
    this.preference.write(automatic);
    if (this.updater) this.updater.autoDownload = automatic;
    this.set({ automatic });
    if (automatic) void this.download();
  }

  /** Marks a downloaded update as being installed, which the window shows; false when there is none. */
  beginInstall(): boolean {
    if (!this.updater || this.state.status !== "ready") return false;
    this.set({ status: "installing" });
    return true;
  }

  /** Quits and installs the update begun above; false when none was. */
  install(): boolean {
    if (!this.updater || this.state.status !== "installing") return false;
    this.updater.quitAndInstall();
    return true;
  }

  private fail(error: unknown): void {
    console.error("[updates] update failed", error instanceof Error ? error.message : String(error));
    // The app is already shutting down to install; the restart in `installAfterShutdown` covers a failure.
    if (this.state.status === "installing") return;
    this.set({ status: "error", percent: null });
  }

  private set(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch };
    this.publish(this.state);
  }
}
