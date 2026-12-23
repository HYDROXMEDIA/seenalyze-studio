// In-app updates from the public download host. Works signed out: nothing here needs an account.
import type { AppUpdater } from "electron-updater";
import type { UpdateState } from "../shared/updates";

const RECHECK_MS = 4 * 60 * 60 * 1000;
/** A check that answers neither way (a hung connection) still ends in a visible failure. */
const CHECK_TIMEOUT_MS = 60_000;

export class AppUpdates {
  private state: UpdateState;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly updater: AppUpdater | null,
    currentVersion: string,
    private readonly publish: (state: UpdateState) => void,
    private readonly checkTimeoutMs = CHECK_TIMEOUT_MS,
  ) {
    this.state = { status: updater ? "idle" : "unsupported", currentVersion, version: null, percent: null };
    if (!updater) return;
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.on("update-available", (info) => this.set({ status: "downloading", version: info.version, percent: 0 }));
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
    if (!this.updater || ["checking", "downloading", "ready"].includes(this.state.status)) return;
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

  install(): void {
    if (this.updater && this.state.status === "ready") this.updater.quitAndInstall();
  }

  private fail(error: unknown): void {
    console.error("[updates] update failed", error instanceof Error ? error.message : String(error));
    this.set({ status: "error", percent: null });
  }

  private set(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch };
    this.publish(this.state);
  }
}
