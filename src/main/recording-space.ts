// Disk space guard for recordings: a recording is refused, or stopped while the
// file can still be closed properly, before the drive runs out.

import type { RecordingStatus } from "../shared/types";
import { diskSpace } from "./storage";

export const MIN_RECORDING_FREE_BYTES = 500 * 1024 * 1024;
const CHECK_INTERVAL_MS = 5000;

type SpaceReader = (folder: string) => Promise<{ freeBytes: number }>;

/**
 * False when the drive is too full to record or export. A drive that cannot be measured does not block anything.
 * `needed` asks for more than the usual minimum, for example room for a second copy of a large video.
 */
export async function hasRecordingSpace(folder: string, space: SpaceReader = diskSpace, needed = 0): Promise<boolean> {
  try {
    return (await space(folder)).freeBytes >= Math.max(MIN_RECORDING_FREE_BYTES, needed);
  } catch (error) {
    console.warn("[recording] free disk space could not be read", error);
    return true;
  }
}

export class LowDiskGuard {
  private busy = false;
  private checkedAt = -Infinity;
  /** Start time of the recording already stopped, so it is stopped and reported once. */
  private stopped: number | undefined;

  constructor(
    private readonly space: SpaceReader = diskSpace,
    private readonly now: () => number = Date.now,
  ) {}

  /** Call often; measures every few seconds and calls `stop` when a running recording is about to fill the drive. */
  async check(folder: string, recording: RecordingStatus, stop: () => Promise<void>): Promise<void> {
    const { active, startedAt } = recording;
    if (!active || startedAt === this.stopped || this.busy || this.now() - this.checkedAt < CHECK_INTERVAL_MS) return;
    this.busy = true;
    this.checkedAt = this.now();
    try {
      if (await hasRecordingSpace(folder, this.space)) return;
      this.stopped = startedAt;
      try {
        await stop();
      } catch (error) {
        // Tried again at the next check.
        this.stopped = undefined;
        console.error("[recording] could not stop the recording on a full disk", error);
      }
    } finally {
      this.busy = false;
    }
  }
}
