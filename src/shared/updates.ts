// The update state the main process publishes to the window, and the channels both use.

export type UpdateStatus = "unsupported" | "idle" | "checking" | "upToDate" | "downloading" | "ready" | "error";

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  /** The newer version, once one is found. */
  version: string | null;
  /** Download progress, 0–100. */
  percent: number | null;
}

export interface UpdatesApi {
  getState(): Promise<UpdateState>;
  check(): Promise<void>;
  install(): Promise<void>;
  onState(listener: (state: UpdateState) => void): () => void;
}

export const UPDATES_IPC = {
  get: "updates:get",
  check: "updates:check",
  install: "updates:install",
  state: "updates:state",
} as const;
