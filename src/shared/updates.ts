// The update state the main process publishes to the window, and the channels both use.

type UpdateStatus = "unsupported" | "idle" | "checking" | "upToDate" | "available" | "downloading" | "ready" | "installing" | "error";

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  /** The newer version, once one is found. */
  version: string | null;
  /** Download progress, 0–100. */
  percent: number | null;
  /** Whether a newer version is downloaded without asking. */
  automatic: boolean;
}

export interface UpdatesApi {
  getState(): Promise<UpdateState>;
  check(): Promise<void>;
  /** Downloads an available version when downloads are not automatic. */
  download(): Promise<void>;
  setAutomatic(automatic: boolean): Promise<void>;
  install(): Promise<void>;
  onState(listener: (state: UpdateState) => void): () => void;
}

export const UPDATES_IPC = {
  get: "updates:get",
  check: "updates:check",
  install: "updates:install",
  download: "updates:download",
  automatic: "updates:automatic",
  state: "updates:state",
} as const;
