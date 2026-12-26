// Studio controller (main process): owns persisted state, accounts and
// secrets, and drives the engine worker through asynchronous calls so the app
// window never waits on the engine. Implements the StudioApi contract.

import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { app, clipboard, dialog, powerMonitor, powerSaveBlocker, screen, shell, type BrowserWindow } from "electron";
import type { Notice, StudioApi, StudioMethod } from "../shared/ipc";
import { softwareFallback } from "../shared/encoder-fallback";
import { IPC } from "../shared/ipc";
import { OVERLAY_KINDS, type DesignRequest, type DesignResult, type OverlayKind } from "../shared/overlays";
import { BROADCAST_TITLE_MAX, clampProfile, PLATFORM_SPECS } from "../shared/platforms";
import { sceneIssues } from "../shared/stream-check";
import { isSignInError } from "../shared/destination-fix";
import type {
  AccountDTO,
  AdvancedStreamSettings,
  BroadcastInfo,
  DestinationConfig,
  DestinationDraft,
  DestinationStatus,
  Rect,
  SourceKind,
  StudioPreferences,
  StreamCheck,
  StudioSnapshot,
  VideoSettings,
} from "../shared/types";
import { ADVANCED_STREAM_RANGES, APP_LINKS, DEFAULT_ADVANCED_STREAM, RECORDING_BITRATE_RANGE, RECORDING_FORMATS, SCALE_FILTERS, STORAGE_CATEGORIES, type AppLink, type StorageUsage } from "../shared/types";
import { OutputStatsProbe } from "./output-stats";
import { EngineClient } from "./engine/client";
import { PREVIEW_DISPLAY_NAME } from "./engine/preview";
import { HotkeyManager } from "./hotkeys";
import { hotkeyProblem, isReservedHotkey, parseHotkeyAction, renameHotkeyTarget, sanitizeHotkeys, type TargetHotkeyKind } from "../shared/hotkeys";
import { DEFAULT_CAPTURE_PREFERENCES, recordingBitrate, sanitizeCapturePreferences } from "../shared/recording-prefs";
import { listMicrophones, resolveDefaultMicrophone } from "./audio-inputs";
import { sanitizeAudioChange, type AudioDeviceChoice } from "../shared/audio";
import { helperPath } from "./screen-recording/pages";
import type { LiveDestination } from "./engine/outputs";
import type { SceneCollection } from "./engine/scenes";
import { CanvasHistory } from "./canvas-history";
import { openInClipper } from "./clipper";
import type { EngineEvent, EngineState } from "./engine/worker";
import { ChatHub, type ChatAccount } from "./chat/hub";
import { openPermissionSettings, permissionSnapshot, requestPermission } from "./permissions";
import { DEFAULT_OVERLAY_PORT, OverlayServer } from "./overlay/server";
import { validateDesign } from "./overlay/design";
import { StreamDataHub } from "./overlay/data";
import { OverlayLibrary, summarize } from "./overlay/library";
import { findPreset, OVERLAY_PRESETS } from "./overlay/presets";
import type { PreviewEditorWindow } from "./preview-editor-window";
import { NativeDisplay } from "./native-display";
import { Projectors, screenChoices, type ProjectorHost } from "./projectors";
import { sanitizeProjectorTarget } from "../shared/projector";
import { ScreenRecorder } from "./screen-recording";
import { appLinkUrl } from "./app-links";
import { setMenuLanguage } from "./menu";
import { SeenalyzeAccountService } from "./seenalyze/account";
import { appLogFiles, appLogFolder, clearAppLogs } from "./log";
import { hasRecordingSpace, LowDiskGuard } from "./recording-space";
import { categoryFolders, diskSpace, isStorageCategory, pathsSize, recordingsSize, removePaths, requestErase, type EraseResult } from "./storage";
import * as twitch from "./platforms/twitch";
import { forgetToken, readToken } from "./platforms/tokens";
import * as youtube from "./platforms/youtube";
import { deleteSecret, getSecret, hasSecret, secretNames, setSecret } from "./secrets";
import { SnapshotGate } from "./snapshot-gate";
import { debounced, readJson, takeMovedAsideFiles, throttled, writeJson } from "./store";
import { CollectionFiles, migrateWorkspace, type WorkspaceFields, sanitizeCollection } from "./collections";
import { Workspace } from "./workspace";
import { findImportCandidates, importRoots, readImportCandidate, readImportFile, type ConvertedCollection } from "./obs-import";
import { DEFAULT_AUDIO_FORMAT, sanitizeVideoFormat, type AudioFormat } from "../shared/formats";
import { availablePresets, isStingerPath, parseTransition, sanitizeTransition, STINGER_EXTENSIONS, type TransitionChoice } from "../shared/transitions";
import { virtualCameraAvailability, virtualCameraScene, type VirtualCameraProbe } from "../shared/virtual-camera";
import { sanitizePlacement, sanitizeTransformPatch } from "../shared/transform-geometry";
import { effectSuitsSource, isEffectKind, sanitizeEffectSnapshots } from "../shared/video-effects";
import { requireBoolean, requireBroadcastInfo, requireDeflection, requireDestinationDraft, requireExternalUrl, requireIdList, requireIndex, requireItemId, requireName, requireObject, requireSourceKind, requireSourceSettings } from "./ipc-validate";

type AccountRecord =
  | ({ platform: "twitch" } & twitch.TwitchAccount & { login?: string })
  | ({ platform: "youtube" } & youtube.YouTubeAccount);

/** Workspace fields: scene collection list, profiles and audio formats (see collections.ts). */
interface PersistedState extends WorkspaceFields {
  version: 1;
  video: VideoSettings;
  encoder: string | null;
  recordingFolder: string | null;
  preferences: StudioPreferences;
  destinations: DestinationConfig[];
  broadcastInfo: Record<string, BroadcastInfo>;
  accounts: AccountRecord[];
  /** The Seenalyze account that connected the channels and saved the stream keys. */
  accountOwner: string | null;
  collection: SceneCollection | null;
  overlayPort: number;
  transition: TransitionChoice;
  /** Global hotkey combos by action (see shared/hotkeys.ts). */
  hotkeys: Record<string, string>;
  /** Stream delay and reconnect behaviour (Settings › Advanced). */
  advanced: AdvancedStreamSettings;
  /** First-run setup finished or skipped. Missing in older files, which count as set up. */
  setupCompleted: boolean;
  /** Headphones for audio monitoring; null follows the system default. */
  monitoringDevice: string | null;
  /** Scene the virtual camera shows; null shows the program output. */
  virtualCamera: { scene: string | null };
  /** Studio mode (preview and program side by side). Missing in older files: off. */
  studioMode: boolean;
}

interface YouTubeBroadcast {
  accountId: string;
  broadcastId: string;
  wentLive: boolean;
  /** Picked from YouTube Studio: the user's broadcast, never deleted by the app. */
  scheduled: boolean;
  liveChatId?: string;
}

const STATE_FILE = "studio.json";

/** Starting size for AI-designed overlays of each kind (1080p canvas pixels). */
const DESIGN_SIZES: Record<OverlayKind, { width: number; height: number }> = {
  chat: { width: 440, height: 720 },
  alert: { width: 900, height: 400 },
  goal: { width: 760, height: 140 },
  eventList: { width: 420, height: 400 },
  viewerCount: { width: 420, height: 100 },
  label: { width: 900, height: 220 },
  ticker: { width: 1920, height: 80 },
  countdown: { width: 480, height: 200 },
  timer: { width: 360, height: 100 },
  socials: { width: 520, height: 100 },
  scene: { width: 1920, height: 1080 },
  custom: { width: 800, height: 600 },
};
/** Far off-screen coordinate for a parked (covered) preview surface. */
const PREVIEW_PARK_OFFSET = -20000;
/** The studio-mode preview's display (the program keeps PREVIEW_DISPLAY_NAME). */
/** How often a signed-in session is checked, so a sign-out elsewhere reaches this computer. */
const SESSION_RECHECK_MS = 5 * 60_000;
/** Focusing the window re-checks too, but not on every click back and forth. */
const SESSION_FOCUS_RECHECK_MS = 30_000;
const STUDIO_DISPLAY_NAME = "seenalyze-studio-preview";
/** The live picture inside a dialog that changes a source or its layout. */
const DIALOG_DISPLAY_NAME = "seenalyze-dialog-preview";
/** How long quitting waits for YouTube to end a live broadcast. */
const QUIT_BROADCAST_TIMEOUT_MS = 4_000;
/** Studio mode switched: longer than the page's 80 ms wait before it reports the new layout. */
const STUDIO_LAYOUT_FALLBACK_MS = 300;

const DEFAULT_VIDEO: VideoSettings = {
  baseWidth: 1920,
  baseHeight: 1080,
  outputWidth: 1920,
  outputHeight: 1080,
  fps: 30,
  scaleFilter: "bicubic",
};

const DEFAULT_PREFERENCES: StudioPreferences = {
  recordingFormat: "mkv",
  recordingBitrateKbps: 12000,
  confirmGoLive: false,
  confirmEndStream: true,
  keepAwakeWhileLive: true,
  ...DEFAULT_CAPTURE_PREFERENCES,
};

const ACTIVE_STATES = new Set(["preparing", "connecting", "live", "reconnecting", "stopping"]);
/** Gathers every destination of a failed encoder group before restarting them on the software encoder. */
const ENCODER_RETRY_DELAY_MS = 300;

export class Studio {
  private state: PersistedState;
  private readonly engine = new EngineClient();
  private engineState: EngineState | null = null;
  private engineErrorKey: string | undefined;
  private readonly statuses = new Map<string, DestinationStatus>();
  private readonly youtubeBroadcasts = new Map<string, YouTubeBroadcast>();
  /** Chat ids of scheduled broadcasts, learned when they are listed. */
  private readonly scheduledChatIds = new Map<string, string>();
  private readonly preparations = new Map<string, { cancelled: boolean }>();
  /** Destinations being restarted on the software encoder after a graphics-card encoder failed. */
  private readonly encoderRetries = new Set<string>();
  /** Destinations already retried on the software encoder, so a second failure is shown instead of looping. */
  private readonly encoderRetried = new Set<string>();
  private encoderRetryTimer: NodeJS.Timeout | null = null;
  /** The program; in studio mode it moves to the program rect. */
  private readonly programDisplay: NativeDisplay;
  /** The editable studio-mode preview (shows `previewScene`). */
  private readonly studioDisplay: NativeDisplay;
  private readonly dialogDisplay: NativeDisplay;
  private dialogQueue: Promise<void> = Promise.resolve();
  /** Where the program goes in studio mode (window points), or null. */
  private programRect: Rect | null = null;
  /** Scene in the studio-mode preview. */
  private previewScene: string | null = null;
  private readonly projectors: Projectors | null;
  private previewRect: Rect | null = null;
  /** Floating UI covers the preview: keep the surface but park it off-screen. */
  private previewHidden = false;
  /** Popups currently cut out of the preview (macOS). */
  private previewCutout = false;
  private previewQueue: Promise<void> = Promise.resolve();
  /**
   * The window's backing scale, from the renderer's devicePixelRatio (0 until
   * reported). It changes only once the window has really moved to a screen
   * with another scale, unlike the screen under the window's bounds, which
   * changes mid-drag.
   */
  private previewScale = 0;
  /** Selected scene item, shared by the main window and the preview editor. */
  private selectedItemId: number | null = null;
  /** Undo/redo steps for canvas edits (move, resize, rotate, crop, presets). */
  private readonly canvasHistory = new CanvasHistory();
  /** Canvas edits and undo steps run one at a time, in order. */
  private canvasQueue: Promise<unknown> = Promise.resolve();
  private twitchSignIn: AbortController | null = null;
  private readonly chat = new ChatHub({
    accounts: () => this.state.accounts as ChatAccount[],
    twitchLogin: async (account) => {
      const login = await twitch.twitchLogin(account);
      const record = this.state.accounts.find((entry) => entry.id === account.id);
      if (record?.platform === "twitch" && record.login !== login) {
        record.login = login;
        this.persist();
      }
      return login;
    },
    youtubeChatId: (accountId) => this.youtubeChatId(accountId),
    youtubeStreaming: () => this.youtubeStreaming(),
    emit: (event) => this.send(IPC.chat, event),
  });
  private readonly library = new OverlayLibrary(path.join(app.getPath("userData"), "overlays"));
  private readonly overlayData = new StreamDataHub(
    this.chat,
    () => this.state.accounts as ChatAccount[],
    () => this.pushSnapshot(),
    () => this.youtubeStreaming(),
  );
  private readonly overlay = new OverlayServer(this.chat, {
    get: (id) => this.library.get(id),
    preset: (id) => findPreset(id),
    subscribe: (listener) => this.overlayData.subscribe(listener),
  });
  readonly account = new SeenalyzeAccountService({
    changed: () => this.pushSnapshot(),
    saveFailed: () => this.notify({ kind: "error", key: "notices.sessionSaveFailed" }),
  });
  private sessionTimer: NodeJS.Timeout | null = null;
  private sessionCheckedAt = 0;
  readonly screenRecorder = new ScreenRecorder({
    recordingFolder: () => this.recordingFolder(),
    setRecordingFolder: (folder) => {
      this.state.recordingFolder = folder;
      this.persist();
      this.pushSnapshot();
    },
    ensureScreenAccess: async () => {
      const state = await requestPermission("screen");
      this.pushSnapshot();
      return state === "granted" || state === "unsupported";
    },
    onStateChange: () => this.pushSnapshot(),
    onError: (kind) =>
      this.notify({
        kind: "error",
        key:
          kind === "start"
            ? "notices.screenRecordingStartFailed"
            : kind === "partial"
              ? "notices.screenRecordingPartial"
              : "notices.screenRecordingStopped",
      }),
    onNotice: (kind) => this.notify({ kind: "info", key: `notices.screenRecording.${kind}` }),
    openClipperDownload: () => shell.openExternal(appLinkUrl("clipper")),
  });
  private shuttingDown = false;
  private eraseResult: EraseResult | null = null;
  // Told once per run of failed saves; the next successful save resets it.
  private saveFailureShown = false;
  private readonly persist = debounced(() => {
    if (this.shuttingDown) return;
    this.saveNow().then(
      () => {
        this.saveFailureShown = false;
      },
      (error: unknown) => {
        console.error("[studio] could not save", error);
        if (this.saveFailureShown) return;
        this.saveFailureShown = true;
        this.notify({ kind: "error", key: "notices.saveFailed" });
      },
    );
  }, 400);
  private readonly pushSnapshot = throttled(() => {
    this.projectors?.refresh();
    this.syncKeepAwake();
    const snapshot = this.snapshot();
    if (this.snapshotGate.changed(snapshot)) this.send(IPC.snapshot, snapshot);
  }, 30);
  private readonly snapshotGate = new SnapshotGate();
  private keepAwakeId: number | null = null;
  private readonly hotkeys = new HotkeyManager(
    { trigger: (action) => this.runHotkey(action), hold: (action, down) => this.holdHotkey(action, down) },
    () => this.pushSnapshot(),
  );
  /** The running recording was started by going live (auto-record). */
  private autoRecording = false;
  private readonly outputStats = new OutputStatsProbe();
  private readonly lowDisk = new LowDiskGuard();
  /** Last virtual camera check; null until the engine has been asked. */
  private virtualCameraProbe: VirtualCameraProbe | null = null;
  /** Scene collections and profiles; switching restarts the engine (see workspace.ts). */
  private readonly workspace: Workspace;
  /** Audio format the running engine reported. */
  private engineAudioFormat: AudioFormat | null = null;
  /** The microphone check failure was already shown this session. */
  private microphoneCheckNoticeShown = false;

  constructor(
    private readonly window: BrowserWindow,
    private readonly quit: () => void,
    private readonly editor: PreviewEditorWindow | null = null,
    projectorPages: Pick<ProjectorHost, "preload" | "load" | "isAppUrl"> | null = null,
  ) {
    this.state = this.loadState();
    this.workspace = new Workspace({
      state: this.state,
      files: new CollectionFiles(path.join(app.getPath("userData"), "scene-collections")),
      locked: () => this.busy || Boolean(this.engineState?.virtualCameraActive),
      stopEngine: () => this.stopEngineForReload(),
      startEngine: () => this.startEngineAfterReload(),
      captureCollection: async () => {
        if (this.engine.running && this.engineState) this.state.collection = await this.engine.call("saveCollection");
      },
      applyVideo: (video) => this.api.setVideoSettings(video),
      writeState: () => this.writeState(),
      settingsChanged: async () => {
        this.ensureEncoder();
        await this.syncReplay();
        this.pushSnapshot();
      },
      pushSnapshot: () => this.pushSnapshot(),
      sanitizeVideo,
      sanitizePreferences,
      sanitizeAdvanced,
      sanitizeProfile: (platform, profile) => clampProfile(platform, profile),
      defaults: { video: DEFAULT_VIDEO, preferences: DEFAULT_PREFERENCES, advanced: DEFAULT_ADVANCED_STREAM },
    });
    const previewFailed = () => this.notify({ kind: "error", key: "errors.codes.preview-failed" });
    this.programDisplay = new NativeDisplay(this.engine, window, PREVIEW_DISPLAY_NAME, null, previewFailed);
    this.studioDisplay = new NativeDisplay(this.engine, window, STUDIO_DISPLAY_NAME, { kind: "studioPreview" }, previewFailed);
    this.dialogDisplay = new NativeDisplay(this.engine, window, DIALOG_DISPLAY_NAME, null, previewFailed);
    this.projectors = projectorPages
      ? new Projectors({
          ...projectorPages,
          engine: this.engine,
          context: () => this.projectorContext(),
          pickScene: (name) => this.api.setActiveScene(name),
          previewFailed,
        })
      : null;
    this.engine.on("event", (event: EngineEvent) => this.onEngineEvent(event));
    this.engine.on("crash", () => this.onEngineCrash());
    window.on("minimize", () => this.applyDisplays(true));
    window.on("restore", () => this.applyDisplays());
    window.on("focus", () => this.hotkeys.recheckInputAccess());
    window.on("focus", () => {
      if (Date.now() - this.sessionCheckedAt >= SESSION_FOCUS_RECHECK_MS) this.recheckSession();
    });
    powerMonitor.on("resume", () => this.recheckSession());
    this.sessionTimer = setInterval(() => this.recheckSession(), SESSION_RECHECK_MS);
    this.sessionTimer.unref?.();
    // The editor window shows its own snapshot once it has loaded.
    editor?.window.webContents.on("did-finish-load", () => {
      this.snapshotGate.reset();
      this.pushSnapshot();
    });
  }

  // ----- lifecycle ----------------------------------------------------------

  async start(): Promise<void> {
    try {
      await this.screenRecorder.start();
    } catch (error) {
      console.error("[studio] screen recording failed to start", error);
      this.notify({ kind: "error", key: "errors.codes.screen-recording-unavailable" });
    }
    try {
      const port = this.overlay.running ? this.state.overlayPort : await this.overlay.start(this.state.overlayPort);
      if (port !== this.state.overlayPort) {
        this.state.overlayPort = port;
        this.persist();
      }
    } catch (error) {
      console.error("[studio] overlay server failed to start", error);
      this.notify({ kind: "error", key: "errors.codes.overlay-server-unavailable" });
    }
    try {
      const defaultMicrophone = await resolveDefaultMicrophone(helperPath("audio-inputs"));
      await this.engine.start({
        vendorRoot: vendorRoot(),
        dataDir: app.getPath("userData"),
        appVersion: app.getVersion(),
        video: this.state.video,
        collection: this.state.collection,
        // A stinger whose video was moved or deleted cannot play; fall back to the default.
        transition: stingerFileOk(this.state.transition) ? this.state.transition : sanitizeTransition(null),
        defaultMicrophone: defaultMicrophone.ok ? defaultMicrophone.value : undefined,
        monitoringDevice: this.state.monitoringDevice ?? undefined,
        audioFormat: this.state.audioFormat ?? undefined,
      });
      // Saved chat overlays follow the overlay server if its port changed.
      await this.engine.call("retargetChatOverlays", `http://127.0.0.1:${this.state.overlayPort}`);
      await this.refreshState();
      this.engineAudioFormat = await this.engine.call("audioFormat").catch((error: unknown) => {
        // Only the audio settings dialog shows it; it reads as unknown there.
        console.warn("[studio] audio format could not be read", error);
        return null;
      });
      this.ensureEncoder();
      await this.syncReplay();
      void this.probeVirtualCamera();
      if (this.engineState?.unavailableSourceCount) this.notify({ kind: "info", key: "notices.sourcesUnavailable" });
      if (!defaultMicrophone.ok) this.notifyMicrophoneCheckFailed();
    } catch (error) {
      console.error("[studio] engine failed to start", error);
      this.engineErrorKey = errorKey(error) === "generic" ? "engine-init-failed" : errorKey(error);
    }
    if (this.eraseResult?.erased) this.notify({ kind: "info", key: "notices.localDataErased" });
    else if (this.eraseResult && this.eraseResult.failed.length > 0) this.notify({ kind: "error", key: "notices.localDataEraseFailed" });
    this.eraseResult = null;
    // Saved settings that could not be read were reset; the user learns where the old file was kept.
    for (const { backup, restored } of takeMovedAsideFiles()) {
      this.notify({ kind: "error", key: restored ? "notices.dataRestored" : "notices.dataReset", values: { file: path.basename(backup) } });
    }
    this.pushSnapshot();
  }

  get busy(): boolean {
    return Boolean(this.engineState?.recording.active || [...this.statuses.values()].some((status) => ACTIVE_STATES.has(status.state)));
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    if (this.sessionTimer) clearInterval(this.sessionTimer);
    this.hotkeys.dispose();
    this.twitchSignIn?.abort();
    for (const preparation of this.preparations.values()) preparation.cancelled = true;
    this.overlay.stop();
    this.overlayData.stopAll();
    // Quitting while live: end the broadcasts too, so a finished scheduled one does not stay selected and one that
    // never went live does not stay on the channel. Bounded so quitting stays quick.
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all([...this.youtubeBroadcasts.keys()].map((id) => this.finishYouTubeBroadcast(id))),
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          console.warn("[studio] YouTube broadcasts did not finish before quitting");
          resolve();
        }, QUIT_BROADCAST_TIMEOUT_MS);
      }),
    ]).catch((error: unknown) => console.error("[studio] could not finish YouTube broadcasts before quitting", error));
    clearTimeout(timer);
    this.chat.stopAll();
    try {
      await this.saveNow();
    } catch (error) {
      console.error("[studio] could not save before quitting", error);
    }
    await this.projectors?.closeAll().catch((error: unknown) => console.error("[studio] projectors did not close cleanly", error));
    this.programDisplay.reset();
    this.studioDisplay.reset();
    this.dialogDisplay.reset();
    try {
      await this.screenRecorder.shutdown();
    } catch (error) {
      console.error("[studio] screen recording did not stop cleanly", error);
    }
    await this.engine.shutdown();
  }

  // ----- API ----------------------------------------------------------------

  readonly api: Pick<StudioApi, StudioMethod> = {
    getSnapshot: async () => this.snapshot(),

    createScene: async (name) => this.mutate(() => this.engine.call("createScene", requireName(name))),
    removeScene: async (name) => {
      requireName(name);
      await this.projectors?.closeShowing("scene", name);
      // The preview moves off the scene first, to the program or the next scene.
      if (this.state.studioMode && this.previewScene === name) {
        const program = this.engineState?.activeScene;
        const fallback = program && program !== name ? program : this.engineState?.scenes.find((scene) => scene.name !== name)?.name;
        if (fallback) await this.setPreviewScene(fallback);
      }
      await this.mutate(() => this.engine.call("removeScene", name));
      if (this.state.virtualCamera.scene === name) await this.api.setVirtualCameraScene(null);
    },
    renameScene: async (name, nextName) => {
      requireName(name);
      requireName(nextName);
      const clean = nextName.trim();
      if (!clean || clean === name) return;
      // The preview keeps showing the same scene object; only its name changes.
      const previewing = this.previewScene === name;
      if (previewing) this.previewScene = clean;
      try {
        await this.mutate(async () => {
          await this.engine.call("renameScene", name, clean);
          this.canvasHistory.renameScene(name, clean);
        });
      } catch (error) {
        if (previewing) this.previewScene = name;
        throw error;
      }
      this.renameHotkeys(["scene"], name, clean);
      if (this.state.virtualCamera.scene === name) await this.api.setVirtualCameraScene(clean);
    },
    // In studio mode a scene loads into the preview; Transition sends it to the program.
    setActiveScene: async (name) => (this.state.studioMode ? this.setPreviewScene(requireName(name)) : this.mutate(() => this.engine.call("setActiveScene", requireName(name)))),
    setStudioMode: async (enabled) => {
      const next = Boolean(enabled);
      if (next === this.state.studioMode) return;
      this.state.studioMode = next;
      this.persist();
      // The edited scene can change; its selection does not carry over.
      this.selectedItemId = null;
      this.previewScene = next ? (this.engineState?.activeScene ?? null) : null;
      await this.syncStudioPreview();
      this.pushSnapshot();
      // The page lays the canvases out again and reports their new rects,
      // which places the displays; this only covers an unchanged layout.
      setTimeout(() => {
        if (!this.window.isDestroyed() && !this.window.isMinimized()) this.applyDisplays();
      }, STUDIO_LAYOUT_FALLBACK_MS);
    },
    studioTransition: async (quick) => {
      const scene = this.state.studioMode ? this.previewScene : null;
      if (!scene || !this.engineState?.scenes.some((entry) => entry.name === scene)) return;
      await this.mutate(() => (quick === "cut" ? this.engine.call("cutToScene", scene) : this.engine.call("setActiveScene", scene)));
    },
    listScreens: async () => screenChoices(),
    openProjector: async (target, screenId) => {
      const clean = sanitizeProjectorTarget(target);
      if (!clean || (screenId !== null && typeof screenId !== "number")) throw new Error("invalid-request");
      if (!this.projectors) throw new Error("invalid-request");
      this.projectors.openProjector(clean, screenId);
    },
    setTransition: async (choice) => {
      // A stinger without a usable file is an error, not a silent switch to Fade.
      if (choice?.id === "stinger" && !parseTransition(choice)) throw new Error("stinger-file-invalid");
      const clean = sanitizeTransition(choice);
      if (!stingerFileOk(clean)) throw new Error("stinger-file-missing");
      await this.engine.call("setTransition", clean);
      this.state.transition = clean;
      this.persist();
      this.pushSnapshot();
    },
    setSceneTransition: async (scene, choice) => {
      const clean = choice === null ? null : parseTransition(choice);
      if (choice !== null && !clean) throw new Error("invalid-request");
      if (clean && !stingerFileOk(clean)) throw new Error("stinger-file-missing");
      await this.mutate(() => this.engine.call("setSceneTransition", requireName(scene), clean));
    },
    pickStingerFile: async () => {
      const result = await dialog.showOpenDialog(this.window, {
        properties: ["openFile"],
        filters: [{ name: "Video", extensions: [...STINGER_EXTENSIONS] }],
      });
      const file = result.canceled ? undefined : result.filePaths[0];
      if (!file) return null;
      if (!isStingerPath(file) || !isFile(file)) throw new Error("stinger-file-invalid");
      const durationMs = await this.engine.call("mediaDurationMs", file);
      return { path: file, durationMs };
    },

    checkVirtualCamera: async () => {
      await this.probeVirtualCamera();
    },
    installVirtualCamera: async () => {
      const probe = await this.probeVirtualCamera();
      if (!probe?.supported || !probe.canInstall) throw new Error("virtual-camera-unavailable");
      if (probe.installed) return;
      // The system approval prompt waits for the user.
      this.virtualCameraProbe = await this.engine.callWithTimeout(5 * 60_000, "installVirtualCamera");
      this.pushSnapshot();
      // macOS finishes the install only after the user approves it in System Settings.
      if (!this.virtualCameraProbe.installed) throw new Error("virtual-camera-approval-needed");
    },
    startVirtualCamera: async () => {
      const probe = this.virtualCameraProbe?.installed ? this.virtualCameraProbe : await this.probeVirtualCamera();
      if (!probe?.supported) throw new Error("virtual-camera-unavailable");
      if (!probe.installed) throw new Error("virtual-camera-not-installed");
      const scene = virtualCameraScene(this.state.virtualCamera.scene, this.engineState?.scenes.map((entry) => entry.name) ?? []);
      await this.mutate(() => this.engine.call("startVirtualCamera", scene));
    },
    stopVirtualCamera: async () => {
      await this.mutate(() => this.engine.call("stopVirtualCamera"));
    },
    setVirtualCameraScene: async (scene) => {
      const names = this.engineState?.scenes.map((entry) => entry.name) ?? [];
      if (scene !== null && !names.includes(requireName(scene))) throw new Error("scene-not-found");
      const clean = virtualCameraScene(scene, names);
      this.state.virtualCamera = { scene: clean };
      this.persist();
      this.pushSnapshot();
      if (this.engine.running && this.engineState) await this.engine.call("setVirtualCameraScene", clean);
    },

    addSource: async (scene, kind, name) => {
      requireName(scene);
      requireSourceKind(kind);
      requireName(name);
      await this.ensureCapturePermission(kind);
      const settings = kind === "chatOverlay" ? { url: this.overlay.chatUrl } : undefined;
      return this.mutate(() => this.engine.call("addSource", scene, kind, name, settings));
    },
    listSourceChoices: async (scene) => this.engine.call("listSourceChoices", requireName(scene)),
    addExistingSource: async (scene, source) => this.mutate(() => this.engine.call("addExistingSource", requireName(scene), requireName(source))),
    removeSceneItem: async (scene, itemId) => this.mutate(() => this.engine.call("removeSceneItem", requireName(scene), requireItemId(itemId))),
    removeMissingSource: async (scene, name) => this.mutate(() => this.engine.call("removeMissingSource", scene === null ? null : requireName(scene), requireName(name))),
    setItemVisible: async (scene, itemId, visible) => this.mutate(() => this.engine.call("setItemVisible", requireName(scene), requireItemId(itemId), requireBoolean(visible))),
    setItemLocked: async (scene, itemId, locked) => this.mutate(() => this.engine.call("setItemLocked", requireName(scene), requireItemId(itemId), requireBoolean(locked))),
    moveSceneItem: async (scene, itemId, direction) => this.mutate(() => this.engine.call("moveSceneItem", requireName(scene), requireItemId(itemId), direction === "up" ? "up" : "down")),
    reorderSceneItem: async (scene, itemId, index) => this.mutate(() => this.engine.call("reorderSceneItem", requireName(scene), requireItemId(itemId), requireIndex(index))),
    applyTransform: async (scene, itemId, preset) => this.canvasEdit(requireName(scene), requireItemId(itemId), () => this.engine.call("applyTransform", scene, itemId, preset)),
    patchItemTransform: async (scene, itemId, patch, commit) => {
      requireName(scene);
      requireItemId(itemId);
      const clean = sanitizeTransformPatch(patch);
      // Live drag updates only touch the engine; the drag end refreshes, saves
      // and records the whole drag as one undo step.
      if (!commit) {
        return this.inCanvasQueue(async () => {
          if (!this.canvasHistory.isDragging(scene, itemId)) this.canvasHistory.startDrag(scene, itemId, await this.engine.call("getItemPlacement", scene, itemId));
          await this.engine.call("patchItemTransform", scene, itemId, clean);
        });
      }
      return this.canvasEdit(scene, itemId, () => this.engine.call("patchItemTransform", scene, itemId, clean)).catch((error: unknown) => {
        // Drags and arrow nudges have no dialog of their own: say why the source moved back.
        this.notify({ kind: "error", key: `errors.codes.${errorKey(error)}` });
        throw error;
      });
    },
    undoCanvas: async () => this.inCanvasQueue(() => this.stepCanvas("undo")),
    redoCanvas: async () => this.inCanvasQueue(() => this.stepCanvas("redo")),
    setSelectedItem: async (scene, itemId) => {
      const next = typeof itemId === "number" && Number.isInteger(itemId) ? itemId : null;
      if (next !== this.selectedItemId) {
        this.selectedItemId = next;
        this.pushSnapshot();
      }
      if (!this.engine.running || !this.engineState) return;
      await this.engine.call("setSelectedItem", scene, typeof itemId === "number" ? itemId : null);
    },
    getItemTransform: async (scene, itemId) => this.engine.call("getItemTransform", requireName(scene), requireItemId(itemId)),
    // A transform shown live by previewItemTransform is undone back to where it started.
    setItemTransform: async (scene, itemId, transform) => this.canvasEdit(requireName(scene), requireItemId(itemId), () => this.engine.call("setItemTransform", scene, itemId, transform)),
    getSourceProperties: async (source) => this.engine.call("getProperties", requireName(source)),
    updateSourceSettings: async (source, settings) => {
      const result = await this.engine.call("updateSettings", requireName(source), requireSourceSettings(settings));
      await this.refreshState();
      this.persist();
      return result;
    },
    clickSourceButton: async (source, property) => {
      const result = await this.engine.call("clickButton", requireName(source), requireName(property));
      await this.refreshState();
      this.persist();
      return result;
    },
    renameSource: async (source, nextName) => {
      requireName(source);
      requireName(nextName);
      const clean = nextName.trim();
      if (!clean || clean === source) return;
      await this.mutate(() => this.engine.call("renameSource", source, clean));
      this.renameHotkeys(["mute", "pushToTalk", "pushToMute"], source, clean);
    },

    moveScene: async (name, direction) => this.mutate(() => this.engine.call("moveScene", String(name), direction === "up" ? "up" : "down")),
    reorderScene: async (name, index) => this.mutate(() => this.engine.call("reorderScene", requireName(name), requireIndex(index))),
    duplicateScene: async (name) => this.mutate(() => this.engine.call("duplicateScene", String(name))),
    duplicateSceneItem: async (scene, itemId) => this.mutate(() => this.engine.call("duplicateSceneItem", requireName(scene), requireItemId(itemId))),
    getItemPlacement: async (scene, itemId) => this.engine.call("getItemPlacement", requireName(scene), requireItemId(itemId)),
    setItemPlacement: async (scene, itemId, placement) => {
      const clean = sanitizePlacement(placement);
      if (!clean) throw new Error("invalid-transform");
      return this.canvasEdit(String(scene), Number(itemId), () => this.engine.call("setItemPlacement", String(scene), Number(itemId), clean));
    },

    // Effects can change a source's size (crop, scaling), so edits refresh the scene state.
    listEffects: async (source) => this.engine.call("listEffects", String(source)),
    addEffect: async (source, kind) => {
      if (!isEffectKind(kind)) throw new Error("invalid-request");
      const sourceKind = this.engineState?.scenes.flatMap((scene) => scene.items).find((item) => item.sourceName === String(source))?.kind;
      if (!effectSuitsSource(kind, sourceKind)) throw new Error("invalid-request");
      return this.mutate(() => this.engine.call("addEffect", String(source), kind));
    },
    removeEffect: async (source, effect) => this.mutate(() => this.engine.call("removeEffect", String(source), String(effect))),
    setEffectEnabled: async (source, effect, enabled) => this.mutate(() => this.engine.call("setEffectEnabled", String(source), String(effect), Boolean(enabled))),
    moveEffect: async (source, effect, direction) => this.mutate(() => this.engine.call("moveEffect", String(source), String(effect), direction === "up" ? "up" : "down")),
    getEffectProperties: async (source, effect) => this.engine.call("getEffectProperties", String(source), String(effect)),
    updateEffectSettings: async (source, effect, settings) => {
      if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error("invalid-request");
      return this.mutate(() => this.engine.call("updateEffectSettings", String(source), String(effect), settings));
    },
    copyEffects: async (source) => this.engine.call("copyEffects", String(source)),
    pasteEffects: async (source, effects) => {
      const sourceKind = this.engineState?.scenes.flatMap((scene) => scene.items).find((item) => item.sourceName === String(source))?.kind;
      // Effects copied from a camera are not pasted onto text or other drawn sources.
      const suited = sanitizeEffectSnapshots(effects).filter((effect) => effectSuitsSource(effect.kind, sourceKind));
      return this.mutate(() => this.engine.call("pasteEffects", String(source), suited));
    },
    pickFile: async (filter, directory) => {
      const result = await dialog.showOpenDialog(this.window, {
        properties: [directory ? "openDirectory" : "openFile"],
        filters: directory ? undefined : parseObsFilter(filter),
      });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },

    setVolume: async (source, deflection) => this.setVolume(requireName(source), requireDeflection(deflection)),
    setMuted: async (source, muted) => {
      requireName(source);
      requireBoolean(muted);
      // Unmuting a microphone opens its device, which needs OS access first.
      if (!muted && this.engineState?.audio.find((entry) => entry.name === source)?.microphone) {
        await this.ensureCapturePermission("microphone");
      }
      return this.mutate(() => this.engine.call("setMuted", source, muted));
    },
    getAudioDetails: async (source) => this.engine.call("audioDetails", String(source)),
    changeAudio: async (source, change) => {
      const clean = sanitizeAudioChange(change);
      if (!clean) throw new Error("invalid-request");
      const details = await this.engine.call("changeAudio", String(source), clean);
      this.persist();
      return details;
    },
    listAudioDevices: async (source) => this.listAudioDevices(String(source)),
    setAudioDevice: async (source, deviceId) => {
      if (typeof deviceId !== "string" || !deviceId || deviceId.length > 512) throw new Error("invalid-request");
      return this.mutate(() => this.engine.call("setAudioDevice", String(source), deviceId));
    },
    getMonitoringDevices: async () => this.engine.call("monitoringDevices"),
    setMonitoringDevice: async (deviceId) => {
      if (typeof deviceId !== "string" || !deviceId || deviceId.length > 512) throw new Error("invalid-request");
      await this.engine.call("setMonitoringDevice", deviceId);
      this.state.monitoringDevice = deviceId === "default" ? null : deviceId;
      this.persist();
    },

    setPreviewBounds: async (rect, pixelRatio) => {
      // The renderer measures in CSS pixels and its devicePixelRatio, both
      // scaled by the page zoom; the preview works in window points and the
      // window's backing scale.
      const zoom = this.window.webContents.getZoomFactor();
      const factor = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
      this.previewRect = rect && {
        x: Math.round(rect.x * factor),
        y: Math.round(rect.y * factor),
        width: Math.round(rect.width * factor),
        height: Math.round(rect.height * factor),
      };
      if (typeof pixelRatio === "number" && Number.isFinite(pixelRatio) && pixelRatio > 0) {
        this.previewScale = Math.round((pixelRatio / factor) * 100) / 100;
      }
      if (!rect) this.previewHidden = false;
      this.syncEditor();
      if (!this.window.isMinimized()) this.applyDisplays();
    },
    setProgramBounds: async (rect, pixelRatio) => {
      // Same units as setPreviewBounds; used only in studio mode.
      const zoom = this.window.webContents.getZoomFactor();
      const factor = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
      this.programRect = rect && {
        x: Math.round(rect.x * factor),
        y: Math.round(rect.y * factor),
        width: Math.round(rect.width * factor),
        height: Math.round(rect.height * factor),
      };
      if (typeof pixelRatio === "number" && Number.isFinite(pixelRatio) && pixelRatio > 0) {
        this.previewScale = Math.round((pixelRatio / factor) * 100) / 100;
      }
      // Placed with the setPreviewBounds call that follows, so both rects
      // change together and no display is made for a size it never keeps.
    },
    setPreviewCutouts: async (rects, dialogs) => {
      const zoom = this.window.webContents.getZoomFactor();
      const factor = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
      const clean = (list: unknown) =>
        (Array.isArray(list) ? (list as Rect[]) : [])
          .slice(0, 64)
          .filter((rect) => [rect?.x, rect?.y, rect?.width, rect?.height].every((value) => typeof value === "number" && Number.isFinite(value)) && rect.width > 0 && rect.height > 0)
          .map((rect) => ({ x: rect.x * factor, y: rect.y * factor, width: rect.width * factor, height: rect.height * factor }));
      const popups = clean(rects);
      const boxes = clean(dialogs);
      const all = [...popups, ...boxes];
      this.programDisplay.setCutouts(all, boxes.length > 0);
      this.studioDisplay.setCutouts(all, boxes.length > 0);
      // A dialog's own live picture sits inside the dialog: only popups are cut from it.
      this.dialogDisplay.setCutouts(popups);
      // The editing layer sits above the preview in its own window and would
      // catch clicks meant for the popup or dialog; it steps aside meanwhile.
      this.previewCutout = all.length > 0;
      this.syncEditor();
    },
    setDialogPreview: async (spec, rect, pixelRatio) => {
      const valid = spec && (spec.kind === "source" || spec.kind === "scene") && typeof spec.name === "string" && spec.name.length > 0;
      const zoom = this.window.webContents.getZoomFactor();
      const factor = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
      const shown =
        valid && rect && [rect.x, rect.y, rect.width, rect.height].every((value) => typeof value === "number" && Number.isFinite(value))
          ? { x: Math.round(rect.x * factor), y: Math.round(rect.y * factor), width: Math.round(rect.width * factor), height: Math.round(rect.height * factor) }
          : null;
      const scale =
        typeof pixelRatio === "number" && Number.isFinite(pixelRatio) && pixelRatio > 0
          ? Math.round((pixelRatio / factor) * 100) / 100
          : screen.getDisplayMatching(this.window.getBounds()).scaleFactor;
      const run = this.dialogQueue.then(async () => {
        if (!shown || !valid) return this.dialogDisplay.hide();
        if (!this.engine.running || !this.engineState) return;
        // A different source or scene needs a new engine display.
        if (JSON.stringify(this.dialogDisplay.spec) !== JSON.stringify(spec)) await this.dialogDisplay.hide();
        this.dialogDisplay.spec = { kind: spec.kind, name: spec.name };
        await this.dialogDisplay.show(shown, scale, () => this.engine.running && this.engineState !== null && !this.window.isDestroyed());
      });
      this.dialogQueue = run.catch((error: unknown) => console.error("[studio] dialog preview update failed", error));
      await run;
    },
    openSourceMenu: async (itemId, x, y) => {
      if (![itemId, x, y].every((value) => typeof value === "number" && Number.isFinite(value))) throw new Error("invalid-request");
      if (this.window.isDestroyed()) return;
      // Keyboard and the menu belong to the main window.
      this.window.focus();
      this.window.webContents.send(IPC.sourceMenu, { itemId, x, y });
    },
    previewItemTransform: async (scene, itemId, transform) => {
      requireName(scene);
      requireItemId(itemId);
      if (transform !== null) requireObject(transform);
      return this.inCanvasQueue(async () => {
        if (transform) {
          // Like a drag: the engine shows it, and Save records one undo step from the start.
          if (!this.canvasHistory.isDragging(scene, itemId)) this.canvasHistory.startDrag(scene, itemId, await this.engine.call("getItemPlacement", scene, itemId));
          await this.engine.call("setItemTransform", scene, itemId, transform);
          return;
        }
        const start = this.canvasHistory.takeDrag(scene, itemId);
        if (start) await this.engine.call("setItemPlacement", scene, itemId, start);
      });
    },
    setPreviewHidden: async (hidden) => {
      if (this.previewHidden === Boolean(hidden)) return;
      this.previewHidden = Boolean(hidden);
      this.syncEditor();
      if (!this.window.isMinimized()) this.applyDisplays();
    },

    setVideoSettings: async (settings) => {
      if (this.busy) throw new Error("settings-locked-live");
      const clean = sanitizeVideo(requireObject(settings) as unknown as VideoSettings);
      await this.engine.call("applyVideo", clean);
      this.state.video = clean;
      // The preview surface is tied to the old canvas; rebuild it.
      this.applyDisplays(true);
      this.applyDisplays();
      this.projectors?.rebuild();
      await this.refreshState();
      this.persist();
    },
    setEncoder: async (encoderId) => {
      if (this.busy) throw new Error("settings-locked-live");
      if (!this.engineState?.encoders.some((encoder) => encoder.id === encoderId)) throw new Error("encoder-unavailable");
      this.state.encoder = encoderId;
      this.persist();
      this.pushSnapshot();
      await this.syncReplay();
    },
    chooseRecordingFolder: async () => {
      const result = await dialog.showOpenDialog(this.window, {
        properties: ["openDirectory", "createDirectory"],
        defaultPath: this.recordingFolder(),
      });
      if (result.canceled || !result.filePaths[0]) return null;
      this.state.recordingFolder = result.filePaths[0];
      this.persist();
      this.pushSnapshot();
      await this.syncReplay();
      return this.state.recordingFolder;
    },
    setPreferences: async (patch) => {
      requireObject(patch);
      const streaming = [...this.statuses.values()].some((status) => ACTIVE_STATES.has(status.state));
      if (streaming && ("confirmGoLive" in patch || "confirmEndStream" in patch || "keepAwakeWhileLive" in patch)) throw new Error("settings-locked-live");
      this.state.preferences = sanitizePreferences({ ...this.state.preferences, ...patch });
      this.persist();
      this.pushSnapshot();
      await this.syncReplay();
    },
    setAdvancedSettings: async (patch) => {
      requireObject(patch);
      // Applies to stream outputs, which are configured when a stream starts.
      if ([...this.statuses.values()].some((status) => ACTIVE_STATES.has(status.state))) throw new Error("settings-locked-live");
      this.state.advanced = sanitizeAdvanced({ ...this.state.advanced, ...patch });
      this.persist();
      this.pushSnapshot();
    },
    createCollection: async (name) => this.workspace.createCollection(name),
    renameCollection: async (id, name) => this.workspace.renameCollection(requireName(id), name),
    duplicateCollection: async (id, name) => this.workspace.duplicateCollection(requireName(id), name),
    removeCollection: async (id) => this.workspace.removeCollection(requireName(id)),
    switchCollection: async (id) => this.workspace.switchCollection(requireName(id)),
    createProfile: async (name) => this.workspace.createProfile(name),
    renameProfile: async (id, name) => this.workspace.renameProfile(requireName(id), name),
    duplicateProfile: async (id, name) => this.workspace.duplicateProfile(requireName(id), name),
    removeProfile: async (id) => this.workspace.removeProfile(requireName(id)),
    switchProfile: async (id) => this.workspace.switchProfile(requireName(id)),
    setOutputFormats: async (patch) => this.workspace.setFormats(patch && typeof patch === "object" ? patch : {}),
    findImports: async () => findImportCandidates(importRoots(process.platform, app.getPath("home"), app.getPath("appData")), process.platform),
    importCollection: async (candidateId, switchTo) => {
      const canvas = { width: this.state.video.baseWidth, height: this.state.video.baseHeight };
      let converted: ConvertedCollection;
      if (candidateId === null) {
        const picked = await dialog.showOpenDialog(this.window, { properties: ["openFile"], filters: [{ name: "JSON", extensions: ["json"] }] });
        const file = picked.canceled ? undefined : picked.filePaths[0];
        if (!file) return null;
        converted = readImportFile(file, process.platform, canvas);
      } else {
        converted = readImportCandidate(String(candidateId), importRoots(process.platform, app.getPath("home"), app.getPath("appData")), process.platform, canvas);
      }
      const result = await this.workspace.importCollection(converted, switchTo === true);
      // The engine knows which source types are really installed.
      return result.switched && this.engineState ? { ...result, unavailableSources: this.engineState.unavailableSourceCount } : result;
    },
    completeSetup: async () => {
      if (this.state.setupCompleted) return;
      this.state.setupCompleted = true;
      this.persist();
      this.pushSnapshot();
    },

    saveDestination: async (draft) => this.saveDestination(requireDestinationDraft(draft)),
    removeDestination: async (id) => {
      requireName(id);
      if (this.isLive(id)) throw new Error("destination-live");
      this.state.destinations = this.state.destinations.filter((destination) => destination.id !== id);
      delete this.state.broadcastInfo[id];
      deleteSecret(secretNames.streamKey(id));
      this.statuses.delete(id);
      this.persist();
      this.pushSnapshot();
    },
    setDestinationEnabled: async (id, enabled) => {
      this.requireDestination(requireName(id)).enabled = requireBoolean(enabled);
      this.persist();
      this.pushSnapshot();
    },

    connectTwitch: async () => {
      // Only one device sign-in at a time; a new request cancels the previous one.
      this.twitchSignIn?.abort();
      const controller = new AbortController();
      this.twitchSignIn = controller;
      const { prompt, done } = await twitch.beginTwitchSignIn(controller.signal);
      done
        .then((account) => {
          if (!this.account.sessionStatus().signedIn) return this.discardChannel("twitch", account.id);
          this.upsertAccount({ platform: "twitch", ...account });
          this.notify({ kind: "success", key: "notices.accountConnected", values: { name: account.displayName, platform: "twitch" } });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          console.error("[studio] Twitch sign-in failed", error);
          // `signIn` lets the open code dialog offer a new code instead of a stale one.
          this.notify({ kind: "error", key: `errors.codes.${errorKey(error)}`, values: { signIn: "twitch" } });
        })
        .finally(() => {
          if (this.twitchSignIn === controller) this.twitchSignIn = null;
        });
      return prompt;
    },
    cancelTwitchSignIn: async () => {
      this.twitchSignIn?.abort();
      this.twitchSignIn = null;
    },
    connectYouTube: async () => {
      const account = await youtube.signInYouTube((ok) => callbackPage(ok));
      // Signed out of Seenalyze while the browser was open: the channel must not stay on this computer.
      if (!this.account.sessionStatus().signedIn) {
        this.discardChannel("youtube", account.id);
        throw new Error("seenalyze-signed-out");
      }
      this.upsertAccount({ platform: "youtube", ...account });
      this.notify({ kind: "success", key: "notices.accountConnected", values: { name: account.displayName, platform: "youtube" } });
    },
    disconnectAccount: async (rawAccountId) => {
      const accountId = requireName(rawAccountId);
      const linked = this.state.destinations.filter((destination) => destination.accountId === accountId);
      if (linked.some((destination) => this.isLive(destination.id))) throw new Error("destination-live");
      this.removeChannel(accountId);
      this.chat.sync();
      this.overlayData.sync();
      this.persist();
      this.pushSnapshot();
    },
    getBroadcastInfo: async (destinationId) => {
      const destination = this.requireDestination(destinationId);
      const saved = this.state.broadcastInfo[destinationId] ?? { title: "" };
      const account = this.accountFor(destination);
      if (account?.platform === "twitch") return { ...saved, ...(await twitch.twitchBroadcastInfo(account)) };
      // A saved destination may hold privacy: undefined (Twitch, or never chosen); the default must still apply.
      return { ...saved, privacy: saved.privacy ?? "public" };
    },
    setBroadcastInfo: async (destinationId, rawInfo) => {
      const info = requireBroadcastInfo(rawInfo);
      const destination = this.requireDestination(destinationId);
      const account = this.accountFor(destination);
      if (account?.platform === "twitch") await twitch.setTwitchBroadcastInfo(account, info);
      this.state.broadcastInfo[destinationId] = {
        title: info.title.trim().slice(0, BROADCAST_TITLE_MAX[destination.platform]),
        categoryId: info.categoryId,
        categoryName: info.categoryName,
        privacy: info.privacy,
        youtubeBroadcastId: account?.platform === "youtube" ? info.youtubeBroadcastId : undefined,
      };
      this.persist();
      this.chat.retargetYouTube();
    },
    listYouTubeBroadcasts: async (destinationId) => {
      const account = this.accountFor(this.requireDestination(destinationId));
      if (account?.platform !== "youtube") return [];
      const broadcasts = await youtube.listUpcomingYouTubeBroadcasts(account);
      for (const { id, liveChatId } of broadcasts) if (liveChatId) this.scheduledChatIds.set(id, liveChatId);
      return broadcasts.map(({ liveChatId: _chat, ...option }) => option);
    },
    searchCategories: async (accountId, query) => {
      if (typeof query !== "string" || query.length > 200) throw new Error("invalid-request");
      return twitch.searchTwitchCategories(requireName(accountId), query);
    },
    openExternal: async (url) => {
      await shell.openExternal(requireExternalUrl(url));
    },

    goLive: async (rawIds) => {
      const destinationIds = requireIdList(rawIds);
      // Without a session no new stream starts (hotkeys reach here too); a running one is never cut off.
      if (!this.busy) {
        const session = this.account.sessionStatus();
        if (!session.signedIn) throw new Error("seenalyze-signed-out");
        if (session.updateRequired) throw new Error("app-update-required");
      }
      // A new attempt by the user may fall back to the software encoder again.
      for (const id of destinationIds) this.encoderRetried.delete(id);
      return this.goLive(destinationIds);
    },
    checkStream: async (destinationIds) => this.checkStream(requireIdList(destinationIds)),
    endStream: async (rawIds) => {
      const destinationIds = requireIdList(rawIds);
      for (const id of destinationIds) {
        const preparation = this.preparations.get(id);
        if (!preparation) continue;
        preparation.cancelled = true;
        const status = this.statuses.get(id);
        if (status) this.onOutputStatus({ ...status, state: "stopping" });
      }
      await this.engine.call("stopOutputs", destinationIds);
    },
    startRecording: async () => {
      try {
        await this.beginRecording();
      } catch (error) {
        // A graphics-card encoder that cannot run here: retry once in software.
        if (errorKey(error) !== "recording-encoder-failed" || !this.switchToSoftwareEncoder()) throw error;
        await this.beginRecording();
      }
    },
    stopRecording: async () => {
      await this.engine.call("stopRecording");
    },
    saveReplay: async () => {
      if (!this.engineState?.replay.active) throw new Error("replay-not-running");
      await this.engine.call("saveReplay");
    },
    setHotkey: async (action, combo) => {
      const parsed = parseHotkeyAction(action);
      if (!parsed) throw new Error("invalid-request");
      const next = { ...this.state.hotkeys };
      if (combo === null) delete next[action];
      else if (hotkeyProblem(action, combo) === null && !isReservedHotkey(combo, process.platform)) next[action] = combo;
      else throw new Error("hotkey-invalid");
      this.state.hotkeys = next;
      this.persist();
      this.syncHotkeys();
      this.pushSnapshot();
      // Push-to-talk starts muted; holding the key opens the microphone.
      if (combo && "target" in parsed && parsed.kind === "pushToTalk") {
        const source = this.engineState?.audio.find((entry) => entry.name === parsed.target);
        if (source && !source.muted) await this.mutate(() => this.engine.call("setMuted", parsed.target, true));
      }
    },
    setHotkeyCapture: async (active) => this.hotkeys.setCapturing(Boolean(active)),
    openInputAccessSettings: async () => this.hotkeys.openInputAccessSettings(),
    revealRecording: async () => {
      const last = this.engineState?.recording.lastFile;
      if (last && existsSync(last)) shell.showItemInFolder(last);
      else await openFolder(this.recordingFolder());
    },
    sendRecordingToClipper: async () => {
      const last = this.engineState?.recording.lastFile;
      if (!last || !existsSync(last)) throw new Error("recording-missing");
      return openInClipper(last).catch((error: unknown) => {
        console.error("[clipper] the recording could not be opened", error);
        throw new Error("clipper-open-failed");
      });
    },
    toggleScreenRecording: async () => {
      // Asking before the picker opens shows the system prompt or the permission dialog.
      if (!this.screenRecorder.state.active) await this.ensureCapturePermission("display");
      await this.screenRecorder.toggle();
    },
    openRecordingEditor: async () => {
      await this.screenRecorder.openEditor(this.window);
    },
    setAppearance: async (theme) => {
      if (theme !== "dark" && theme !== "light") throw new Error("invalid-request");
      this.screenRecorder.setTheme(theme);
    },
    setInterfaceLanguage: async (locale) => {
      if (typeof locale !== "string" || locale.length > 20) throw new Error("invalid-request");
      await setMenuLanguage(locale);
      await this.screenRecorder.setLanguage(locale);
    },
    quitApp: async () => this.quit(),
    requestPermission: async (kind) => {
      if (kind !== "camera" && kind !== "microphone" && kind !== "screen") throw new Error("invalid-request");
      const state = await requestPermission(kind);
      this.pushSnapshot();
      return state;
    },
    openPermissionSettings: async (kind) => {
      if (kind !== "camera" && kind !== "microphone" && kind !== "screen") throw new Error("invalid-request");
      await openPermissionSettings(kind);
    },
    relaunchApp: async () => {
      if (this.busy) throw new Error("destination-live");
      app.relaunch();
      this.quit();
    },
    getChat: async () => this.chat.state(),

    listOverlays: async () => this.library.list(),
    listOverlayPresets: async () =>
      OVERLAY_PRESETS.map(({ id, name, kind, description, accent, width, height }) => ({ id, name, kind, description, accent, width, height })),
    getOverlay: async (id) => this.library.require(requireName(id)),
    createOverlayFromPreset: async (presetId, name) => summarize(this.library.createFromPreset(String(presetId), requireName(name))),
    updateOverlay: async (id, patch) => {
      const before = this.library.require(requireName(id));
      const overlay = this.library.update(before.id, patch ?? {});
      if (patch?.values) this.overlay.pushSettings(overlay);
      if (overlay.width !== before.width || overlay.height !== before.height) {
        await this.engine.call("resizeOverlaySources", overlay.id, overlay.width, overlay.height);
      }
      return overlay;
    },
    resetOverlay: async (id) => {
      const overlay = this.library.reset(requireName(id));
      this.overlay.pushSettings(overlay);
      return overlay;
    },
    duplicateOverlay: async (id, name) => summarize(this.library.duplicate(requireName(id), requireName(name))),
    deleteOverlay: async (id) => this.library.remove(requireName(id)),
    addOverlayToScene: async (id, scene) => {
      const overlay = this.library.require(requireName(id));
      const settings = { url: this.overlay.overlayUrl(overlay.id), width: overlay.width, height: overlay.height, shutdown: false, restart_when_active: false };
      return this.mutate(() => this.engine.call("addSource", scene, "overlay", overlay.name, settings));
    },
    overlayPreviewUrl: async (target) => {
      if (target?.overlayId) return this.overlay.overlayUrl(this.library.require(target.overlayId).id, true);
      if (target?.presetId && findPreset(target.presetId)) return this.overlay.presetUrl(target.presetId);
      throw new Error("overlay-not-found");
    },
    designOverlay: async (request) => this.designOverlay(request),
    resetStreamSession: async () => this.overlayData.resetSession(),

    getSeenalyzeAccount: async () => {
      if (!this.account.signedIn) return null;
      try {
        const profile = await this.account.refreshProfile();
        this.claimChannels();
        return profile;
      } catch (error) {
        if (errorKey(error) === "seenalyze-signed-out") return null;
        // Offline: fall back to the last known profile. Without one the account cannot be shown, which is not
        // the same as signed out, so the error goes to the page (it offers a retry).
        const cached = this.account.cachedProfile();
        if (cached) return cached;
        throw error;
      }
    },
    signInSeenalyze: async () => {
      const profile = await this.account.signIn();
      const owner = this.state.accountOwner;
      // Another account would take over the channels of a running stream: not until it ends.
      if (this.live && owner && this.account.userId && owner !== this.account.userId) {
        await this.account.signOut();
        throw new Error("sign-in-other-account-live");
      }
      this.claimChannels();
      this.window.show();
      this.window.focus();
      return profile;
    },
    signOutSeenalyze: async () => {
      // The sign-in screen would take the stop buttons away.
      if (this.live) throw new Error("sign-out-live");
      this.clearChannels();
      await this.account.signOut();
    },
    cancelSeenalyzeSignIn: async () => this.account.cancelSignIn(),
    openThirdPartyNotices: async () => {
      const root = app.isPackaged ? process.resourcesPath : app.getAppPath();
      const failure = await shell.openPath(path.join(root, "THIRD_PARTY_NOTICES.txt"));
      if (failure) {
        console.error("[studio] third-party notices could not be opened", failure);
        throw new Error("file-open-failed");
      }
    },
    reportProblem: async () => {
      clipboard.writeText(`SEENALYZE STUDIO ${app.getVersion()} · ${process.platform} ${process.getSystemVersion()} ${process.arch}`);
      this.notify({ kind: "info", key: "notices.problemDetailsCopied" });
      await openFolder(appLogFolder());
      await shell.openExternal(appLinkUrl("help"));
    },
    setSeenalyzeLanguage: async (language) => {
      if (!this.account.signedIn) return;
      await this.account.saveLanguage(String(language));
    },
    getAppInfo: async () => ({ version: app.getVersion(), platform: process.platform }),
    openAppLink: async (link) => {
      if (typeof link !== "string" || !(APP_LINKS as readonly string[]).includes(link)) throw new Error("invalid-request");
      await shell.openExternal(appLinkUrl(link as AppLink));
    },
    openLogsFolder: async () => openFolder(appLogFolder()),
    openRecordingsFolder: async () => openFolder(this.recordingFolder()),
    getStorageUsage: async () => this.storageUsage(),
    cleanStorage: async (category) => {
      if (!isStorageCategory(category)) throw new Error("invalid-request");
      if (this.storageLocked(category)) throw new Error("storage-busy");
      if (category === "logs") await clearAppLogs();
      else {
        if (category === "captionModels") await this.screenRecorder.releaseCaptionRuntime();
        await removePaths(categoryFolders(app.getPath("userData"))[category]);
      }
      return this.storageUsage();
    },
    eraseLocalData: async () => {
      if (this.storageLocked("editorData")) throw new Error("storage-busy");
      try {
        this.clearChannels();
        await this.account.signOut();
      } catch (error) {
        // The saved sign-in is wiped by the reset either way; only the online sign-out was skipped.
        console.warn("[studio] sign-out before erasing local data failed", error instanceof Error ? error.message : "unknown error");
      }
      await requestErase(app.getPath("userData"));
      app.relaunch();
      this.quit();
    },
    setChatActive: async (active) => this.chat.setActive(Boolean(active)),
    restartEngine: async () => {
      if (this.engine.running && this.engineState) return;
      await this.engine.shutdown();
      this.engineErrorKey = undefined;
      for (const [id, status] of this.statuses) if (ACTIVE_STATES.has(status.state)) this.statuses.delete(id);
      this.pushSnapshot();
      await this.start();
      this.applyDisplays();
      this.projectors?.reapply();
    },
  };

  // ----- account & channels ----------------------------------------------------

  /** Streaming or recording, the screen included. */
  private get live(): boolean {
    return this.busy || this.screenRecorder.state.active;
  }

  /** Checks a signed-in session in the background; a rejected one signs the app out, anything else waits. */
  private recheckSession(): void {
    if (this.shuttingDown || !this.account.sessionStatus().signedIn) return;
    this.sessionCheckedAt = Date.now();
    this.account
      .refreshProfile()
      .then(() => this.claimChannels())
      .catch((error: unknown) => console.warn("[studio] session check failed", errorKey(error)));
  }

  /** Channels and stream keys belong to the account that added them; another account starts without them. */
  private claimChannels(): void {
    const user = this.account.userId;
    if (!user || user === this.state.accountOwner) return;
    if (this.state.accountOwner) {
      this.clearChannels();
      this.notify({ kind: "info", key: "notices.channelsRemoved" });
    }
    this.state.accountOwner = user;
    this.persist();
  }

  /** Disconnects every YouTube and Twitch account and deletes every saved stream key. */
  private clearChannels(): void {
    this.twitchSignIn?.abort();
    for (const account of [...this.state.accounts]) this.removeChannel(account.id);
    for (const destination of this.state.destinations) {
      deleteSecret(secretNames.streamKey(destination.id));
      destination.enabled = false;
    }
    for (const info of Object.values(this.state.broadcastInfo)) info.youtubeBroadcastId = undefined;
    this.state.accountOwner = null;
    this.chat.sync();
    this.overlayData.sync();
    this.persist();
    this.pushSnapshot();
  }

  /** Forgets one connected account here and revokes it at the platform; its destinations fall back to a stream key. */
  private removeChannel(accountId: string): void {
    const account = this.state.accounts.find((entry) => entry.id === accountId);
    if (account) this.discardChannel(account.platform, accountId);
    else forgetToken(accountId);
    this.state.accounts = this.state.accounts.filter((entry) => entry.id !== accountId);
    for (const destination of this.state.destinations) {
      if (destination.accountId !== accountId) continue;
      destination.accountId = undefined;
      destination.mode = "manual";
      destination.enabled = false;
    }
  }

  private discardChannel(platform: AccountRecord["platform"], accountId: string): void {
    let token: ReturnType<typeof readToken> = null;
    try {
      token = readToken(accountId);
    } catch (error) {
      // Locked secure storage: the token can't be revoked online, but it is still forgotten here.
      console.warn("[studio] token unreadable while disconnecting", error instanceof Error ? error.message : "unknown error");
    }
    if (token) {
      const revoke = platform === "twitch" ? twitch.revokeTwitch : youtube.revokeYouTube;
      revoke(token.accessToken).catch((error: unknown) => console.error("[studio] token revoke failed", error));
    }
    forgetToken(accountId);
  }

  // ----- storage --------------------------------------------------------------

  /** Live, recording (stream or screen), exporting or generating captions. */
  private storageBusy(): boolean {
    const locks = this.screenRecorder.storageLocks;
    return this.busy || this.screenRecorder.state.active || locks.exporting || locks.captioning;
  }

  /** Cleaning a category is blocked; an open recording editor also holds the editor data and caption files. */
  private storageLocked(category: (typeof STORAGE_CATEGORIES)[number]): boolean {
    if (this.storageBusy()) return true;
    return category !== "logs" && this.screenRecorder.storageLocks.editorsOpen;
  }

  private async storageUsage(): Promise<StorageUsage> {
    const userData = app.getPath("userData");
    const folders = categoryFolders(userData);
    // A folder that cannot be read shows as unknown (with a log line) instead of failing the whole page.
    const measure = async <T>(label: string, read: () => Promise<T>): Promise<T | null> => {
      try {
        return await read();
      } catch (error) {
        console.error(`[storage] could not read ${label}`, error);
        return null;
      }
    };
    const [editorData, captionModels, logs, recordings, disk] = await Promise.all([
      measure("editor data", () => pathsSize(folders.editorData)),
      measure("caption models", () => pathsSize(folders.captionModels)),
      measure("logs", () => pathsSize(appLogFiles())),
      measure("recordings", () => recordingsSize(this.recordingFolder())),
      measure("disk", () => diskSpace(userData)),
    ]);
    const bytes = { editorData, captionModels, logs };
    return {
      disk,
      categories: STORAGE_CATEGORIES.map((id) => ({ id, bytes: bytes[id], locked: this.storageLocked(id) })),
      recordings: { bytes: recordings },
      busy: this.storageBusy(),
    };
  }

  /** Told once after a start that carried out (or failed to carry out) an erase request. */
  reportErase(result: EraseResult): void {
    this.eraseResult = result;
  }

  // ----- overlay designer ---------------------------------------------------

  private async designOverlay(request: DesignRequest): Promise<DesignResult> {
    const prompt = String(request?.prompt ?? "").trim();
    if (!prompt || prompt.length > 2000) throw new Error("invalid-request");
    const kind = OVERLAY_KINDS.includes(request.kind) ? request.kind : "custom";
    const existing = request.overlayId ? this.library.require(request.overlayId) : undefined;
    const { design, creditsCharged } = await this.account.design({ prompt, kind, overlayId: existing?.id }, existing);
    // The dashboard validates too; never trust a design without checking it here.
    const valid = validateDesign(design);
    if (!valid) throw new Error("design-invalid");
    if (existing) {
      const overlay = this.library.replaceDesign(existing.id, valid);
      this.overlay.reloadOverlay(overlay.id);
      return { overlay: summarize(overlay), creditsCharged };
    }
    const size = DESIGN_SIZES[kind];
    return { overlay: summarize(this.library.createFromDesign(valid, kind, size)), creditsCharged };
  }

  // ----- go live ------------------------------------------------------------

  private async checkStream(destinationIds: string[]): Promise<StreamCheck> {
    if (!this.engineState || this.shuttingDown) throw new Error("engine-not-ready");
    const ids = [...new Set(destinationIds)];
    const issues: StreamCheck["issues"] = [];
    const readyDestinationIds: string[] = [];
    for (const id of ids) {
      const destination = this.requireDestination(id);
      if (this.isLive(id)) continue;
      let key: string | undefined;
      if (destination.mode === "account") {
        const account = this.accountFor(destination);
        if (!account || !readToken(account.id)) key = "errors.codes.account-signed-out";
        else if (account.platform === "twitch" ? !twitch.twitchConfigured() : !youtube.youtubeConfigured()) key = `errors.codes.${account.platform}-not-configured`;
      } else if (!hasSecret(secretNames.streamKey(id))) key = "errors.codes.stream-key-missing";
      if (key) issues.push({ key, blocking: true, destinationId: id });
      else readyDestinationIds.push(id);
    }
    const scene = await this.engine.call("sceneReadiness");
    issues.push(...sceneIssues(scene));
    return { readyDestinationIds, scene: scene.scene, issues };
  }

  private async goLive(destinationIds: string[]): Promise<void> {
    const encoderId = this.encoderId();
    if (!this.engineState || this.shuttingDown) throw new Error("engine-not-ready");
    const targets = [...new Set(destinationIds)].map((id) => this.requireDestination(id)).filter((destination) => !this.isLive(destination.id));
    if (targets.length === 0) return;
    for (const destination of targets) {
      this.preparations.set(destination.id, { cancelled: false });
      this.onOutputStatus({ id: destination.id, state: "preparing", kbps: 0, droppedFrames: 0, totalFrames: 0, encoderGroup: null });
    }

    const resolved = await Promise.allSettled(targets.map((destination) => this.resolveIngest(destination)));
    const ready: LiveDestination[] = [];
    resolved.forEach((result, index) => {
      const destination = targets[index];
      const cancelled = this.preparations.get(destination.id)?.cancelled || this.shuttingDown || !this.engineState;
      this.preparations.delete(destination.id);
      if (cancelled) {
        this.onOutputStatus({ id: destination.id, state: "idle", kbps: 0, droppedFrames: 0, totalFrames: 0, encoderGroup: null });
        // A YouTube broadcast made while this was being cancelled (for example by an engine crash) is removed too.
        void this.finishYouTubeBroadcast(destination.id);
        return;
      }
      if (result.status === "fulfilled") {
        ready.push(result.value);
        return;
      }
      console.error(`[studio] could not prepare ${destination.platform} destination`, result.reason);
      this.failDestination(destination.id, `errors.codes.${errorKey(result.reason)}`);
    });
    if (ready.length === 0) return;
    try {
      await this.engine.call("startOutputs", ready, encoderId, this.state.advanced);
    } catch (error) {
      console.error("[studio] outputs failed to start", error);
      if (errorKey(error) === "engine-timeout") {
        // The engine may still start them once it catches up; stop them so nothing streams while shown as failed.
        await this.engine.call("stopOutputs", ready.map(({ config }) => config.id)).catch((stopError: unknown) => {
          console.error("[studio] could not stop destinations after a start timeout", stopError);
        });
      }
      for (const { config } of ready) this.failDestination(config.id, `errors.codes.${errorKey(error)}`);
      return;
    }
    await this.autoStartRecording();
  }

  private failDestination(id: string, errorKeyValue: string): void {
    this.onOutputStatus({ id, state: "error", kbps: 0, droppedFrames: 0, totalFrames: 0, encoderGroup: null, errorKey: errorKeyValue });
  }

  private async resolveIngest(destination: DestinationConfig): Promise<LiveDestination> {
    const account = this.accountFor(destination);
    const info = this.state.broadcastInfo[destination.id] ?? { title: "" };

    if (destination.mode === "account") {
      if (!account) throw new Error("account-signed-out");
      if (account.platform === "twitch") {
        if (info.title) await twitch.setTwitchBroadcastInfo(account, info);
        return { config: destination, server: twitch.TWITCH_INGEST, streamKey: await twitch.twitchStreamKey(account) };
      }
      const ingest = await youtube.youtubeIngest(account);
      if (account.streamId !== ingest.streamId) {
        account.streamId = ingest.streamId;
        this.persist();
      }
      const scheduled = Boolean(info.youtubeBroadcastId);
      const broadcast = info.youtubeBroadcastId
        ? await youtube.useExistingYouTubeBroadcast(account, info.youtubeBroadcastId, ingest.streamId)
        : await youtube.createYouTubeBroadcast(account, ingest.streamId, info);
      this.youtubeBroadcasts.set(destination.id, { accountId: account.id, broadcastId: broadcast.id, wentLive: false, scheduled, liveChatId: broadcast.liveChatId });
      this.chat.retargetYouTube();
      return { config: destination, server: ingest.server, streamKey: ingest.streamKey };
    }

    const streamKey = getSecret(secretNames.streamKey(destination.id));
    if (!streamKey) throw new Error("stream-key-missing");
    if (!/^rtmps?:\/\/\S+$/iu.test(destination.server)) throw new Error("invalid-server");
    return { config: destination, server: destination.server, streamKey };
  }

  private onOutputStatus(incoming: DestinationStatus): void {
    let status = incoming;
    const previous = this.statuses.get(status.id);
    if (status.state === "live" || status.state === "idle") this.encoderRetried.delete(status.id);
    // A graphics-card encoder that is listed but cannot run on this machine
    // (driver too old, card busy or in use by another app, unsupported
    // setting) fails at start: switch to the software encoder and retry once.
    if (status.state === "error" && status.errorKey === "errors.output.encoder" && previous?.state !== "live" && this.retryOnSoftwareEncoder(status.id)) {
      status = { ...status, state: "preparing", errorKey: undefined };
    }
    // A new stream (nothing was live, and this is not a reconnect) starts the "this stream" overlay counters at zero.
    const streamStarted =
      status.state === "live" &&
      previous?.state !== "live" &&
      previous?.state !== "reconnecting" &&
      ![...this.statuses.values()].some((entry) => entry.id !== status.id && (entry.state === "live" || entry.state === "reconnecting"));
    if (streamStarted) this.overlayData.resetSession();
    this.statuses.set(status.id, status);
    // A stream key destination creates no broadcast here: going live is what starts the fast chat lookup.
    if (status.state === "live" && previous?.state !== "live" && this.state.destinations.some((entry) => entry.id === status.id && entry.platform === "youtube")) {
      this.chat.retargetYouTube();
    }
    const broadcast = this.youtubeBroadcasts.get(status.id);
    if (broadcast && status.state === "live") broadcast.wentLive = true;
    const ended = previous && ACTIVE_STATES.has(previous.state) && !ACTIVE_STATES.has(status.state);
    if (ended) void this.finishYouTubeBroadcast(status.id);
    if (ended && !this.isStreaming()) this.autoStopRecording();
    if (status.state === "error" && status.errorKey && previous?.state !== "error") {
      const destination = this.state.destinations.find((entry) => entry.id === status.id);
      this.notify({ kind: "error", key: status.errorKey, values: { name: destination?.name ?? "" } });
    }
    this.pushSnapshot();
  }

  /**
   * Queues a destination to restart on the software encoder, switching the
   * saved encoder when it is a graphics-card encoder. Returns false when no
   * retry applies (already retried, no software encoder, or already software
   * before this failure), so the error is shown as usual.
   */
  private retryOnSoftwareEncoder(destinationId: string): boolean {
    if (this.shuttingDown || this.encoderRetried.has(destinationId)) return false;
    // Siblings sharing the failed encoder report after the switch; retry them too.
    if (!this.switchToSoftwareEncoder() && this.encoderRetries.size === 0) return false;
    this.encoderRetried.add(destinationId);
    this.encoderRetries.add(destinationId);
    // The broadcast made for the failed attempt never went live; a new one is made on retry.
    void this.finishYouTubeBroadcast(destinationId);
    this.preparations.set(destinationId, { cancelled: false });
    if (this.encoderRetryTimer) clearTimeout(this.encoderRetryTimer);
    // Short wait so every destination of the failed encoder group restarts together.
    this.encoderRetryTimer = setTimeout(() => {
      this.encoderRetryTimer = null;
      const ids = [...this.encoderRetries];
      this.encoderRetries.clear();
      const restart: string[] = [];
      for (const id of ids) {
        const cancelled = this.preparations.get(id)?.cancelled || this.shuttingDown;
        this.preparations.delete(id);
        const idle: DestinationStatus = { id, state: "idle", kbps: 0, droppedFrames: 0, totalFrames: 0, encoderGroup: null };
        if (cancelled) this.onOutputStatus(idle);
        else {
          // goLive skips destinations it sees as active; it sets "preparing" again at once.
          this.statuses.set(id, idle);
          restart.push(id);
        }
      }
      if (restart.length === 0) return;
      this.goLive(restart).catch((error: unknown) => {
        console.error("[studio] software encoder retry failed", error);
        for (const id of restart) this.failDestination(id, `errors.codes.${errorKey(error)}`);
      });
    }, ENCODER_RETRY_DELAY_MS);
    return true;
  }

  /**
   * Replaces a graphics-card encoder that failed with the software encoder,
   * saves the choice and tells the user. False when the current encoder is
   * already software or none is available.
   */
  private switchToSoftwareEncoder(): boolean {
    if (this.shuttingDown) return false;
    const software = softwareFallback(this.engineState?.encoders ?? [], this.state.encoder);
    if (!software) return false;
    console.warn(`[studio] encoder ${this.state.encoder ?? "none"} failed to start; switching to ${software}`);
    this.state.encoder = software;
    this.persist();
    this.pushSnapshot();
    this.notify({ kind: "info", key: "notices.encoderFallback" });
    this.syncReplay().catch((error: unknown) => console.error("[studio] instant replay could not follow the encoder change", error));
    return true;
  }

  private async beginRecording(): Promise<void> {
    const folder = this.recordingFolder();
    if (!existsSync(folder)) throw new Error("recording-folder-missing");
    if (!(await hasRecordingSpace(folder))) throw new Error("recording-disk-full");
    await this.engine.call("startRecording", folder, this.encoderId(), {
      format: this.state.preferences.recordingFormat,
      bitrateKbps: recordingBitrate(this.state.preferences, this.state.destinations),
      shareStreamEncoder: this.state.preferences.recordingMatchStream,
      tracks: this.state.recordingTracks,
    });
    this.autoRecording = false;
    await this.refreshState();
  }

  /** A YouTube broadcast is prepared, or a YouTube destination is starting or live. */
  private youtubeStreaming(): boolean {
    return this.youtubeBroadcasts.size > 0 || this.state.destinations.some((destination) => destination.platform === "youtube" && this.isLive(destination.id));
  }

  /** Chat of the broadcast being streamed, else of the scheduled broadcast picked for the next stream. */
  private youtubeChatId(accountId: string): string | undefined {
    for (const broadcast of this.youtubeBroadcasts.values()) {
      if (broadcast.accountId === accountId && broadcast.liveChatId) return broadcast.liveChatId;
    }
    for (const destination of this.state.destinations) {
      if (destination.accountId !== accountId || !destination.enabled) continue;
      const picked = this.state.broadcastInfo[destination.id]?.youtubeBroadcastId;
      const chatId = picked ? this.scheduledChatIds.get(picked) : undefined;
      if (chatId) return chatId;
    }
    return undefined;
  }

  /** Ends (or removes) the broadcast of a destination that stopped; never rejects. */
  private async finishYouTubeBroadcast(destinationId: string): Promise<void> {
    const broadcast = this.youtubeBroadcasts.get(destinationId);
    if (!broadcast) return;
    this.youtubeBroadcasts.delete(destinationId);
    this.chat.retargetYouTube();
    const account = this.state.accounts.find((entry) => entry.id === broadcast.accountId);
    if (account?.platform !== "youtube") return;
    if (broadcast.scheduled) {
      // A finished broadcast can't be streamed into again; the next stream makes a new one.
      const saved = this.state.broadcastInfo[destinationId];
      if (broadcast.wentLive && saved?.youtubeBroadcastId === broadcast.broadcastId) {
        saved.youtubeBroadcastId = undefined;
        this.persist();
      }
      // The user scheduled it in YouTube Studio; leave it there if it never went live.
      if (!broadcast.wentLive) return;
    }
    const finish = broadcast.wentLive ? youtube.completeYouTubeBroadcast : youtube.deleteYouTubeBroadcast;
    await finish(account, broadcast.broadcastId).catch((error: unknown) => {
      console.error("[studio] YouTube broadcast cleanup failed", error);
      // A live broadcast also ends by itself once video stops arriving; one that never went live stays on the channel.
      if (!broadcast.wentLive) this.notify({ kind: "error", key: "notices.youtubeCleanupFailed" });
    });
  }

  // ----- engine events ------------------------------------------------------

  private onEngineEvent(event: EngineEvent): void {
    switch (event.type) {
      case "status":
        this.onOutputStatus(event.status);
        break;
      case "recording": {
        if (this.engineState) this.engineState.recording = event.status;
        const wasAuto = this.autoRecording;
        if (!event.status.active) this.autoRecording = false;
        if (event.status.errorKey === "errors.output.recordingEncoder" && this.switchToSoftwareEncoder()) {
          this.pushSnapshot();
          this.api.startRecording()
            .then(() => {
              if (wasAuto) this.markAutoRecording();
            })
            .catch((error: unknown) => {
              console.error("[studio] recording could not restart on the software encoder", error);
              this.notify({ kind: "error", key: `errors.codes.${errorKey(error)}` });
            });
          break;
        }
        if (event.status.errorKey) this.notify({ kind: "error", key: event.status.errorKey });
        this.pushSnapshot();
        break;
      }
      case "levels":
        // Meters update 15 times a second; nobody sees them while the window is hidden or minimized.
        if (!this.window.isDestroyed() && this.window.isVisible() && !this.window.isMinimized()) this.send(IPC.audioLevels, event.levels);
        break;
      case "replay":
        if (this.engineState) this.engineState.replay = event.status;
        if (event.status.errorKey) this.notify({ kind: "error", key: event.status.errorKey });
        this.pushSnapshot();
        break;
      case "replaySaved":
        if (event.file) this.notify({ kind: "success", key: "notices.replaySaved", values: { file: path.basename(event.file), folder: path.dirname(event.file) } });
        else this.notify({ kind: "error", key: "errors.output.replaySaveFailed" });
        break;
      case "stats": {
        for (const output of event.outputs) {
          const current = this.statuses.get(output.id);
          if (current) Object.assign(current, { kbps: output.kbps, droppedFrames: output.droppedFrames, totalFrames: output.totalFrames });
        }
        this.outputStats.refresh(this.recordingFolder(), this.engineState?.recording ?? { active: false });
        this.send(IPC.stats, { ...event.stats, ...this.outputStats.latest() });
        void this.lowDisk.check(this.recordingFolder(), this.engineState?.recording ?? { active: false }, async () => {
          await this.api.stopRecording();
          this.notify({ kind: "error", key: "notices.recordingStoppedLowDisk" });
        });
        if (event.outputs.length > 0) this.pushSnapshot();
        break;
      }
    }
  }

  /**
   * Stops the engine for a collection or audio-format switch: saves the
   * collection it holds into the state first, then tears it down like a quit.
   * Displays are reset as after a crash and rebuilt by startEngineAfterReload.
   */
  private async stopEngineForReload(): Promise<void> {
    if (this.engine.running && this.engineState) this.state.collection = await this.engine.call("saveCollection");
    this.forgetEngineRun();
    this.pushSnapshot();
    await this.engine.shutdown();
  }

  /** Drops what belonged to the engine that just ended: its state, displays, selection and undo steps (item ids change). */
  private forgetEngineRun(): void {
    this.engineState = null;
    this.selectedItemId = null;
    this.canvasHistory.clear();
    this.programDisplay.reset();
    this.studioDisplay.reset();
    this.dialogDisplay.reset();
    this.projectors?.reset();
    this.editor?.setRect(null);
  }

  private async startEngineAfterReload(): Promise<void> {
    this.engineErrorKey = undefined;
    await this.start();
    this.applyDisplays();
    this.projectors?.reapply();
  }

  private onEngineCrash(): void {
    this.engineErrorKey = "engine-stopped";
    this.forgetEngineRun();
    for (const preparation of this.preparations.values()) preparation.cancelled = true;
    for (const status of this.statuses.values()) {
      if (ACTIVE_STATES.has(status.state)) this.onOutputStatus({ ...status, state: "error", kbps: 0, errorKey: "errors.codes.engine-stopped" });
    }
    this.notify({ kind: "error", key: "errors.codes.engine-stopped" });
    this.pushSnapshot();
  }

  // ----- preview ------------------------------------------------------------

  /**
   * The rect the surface should occupy. While floating UI covers the preview it
   * keeps its size but moves off-screen: tearing the display down and recreating
   * it (new IOSurface on macOS) for every menu was slow and could leave the
   * preview missing after the menu closed.
   */
  private shownPreviewRect(): Rect | null {
    const rect = this.previewRect;
    if (!rect || !this.previewHidden) return rect;
    return { ...rect, x: PREVIEW_PARK_OFFSET, y: PREVIEW_PARK_OFFSET };
  }

  /** The editor window covers the visible preview only (never while parked or torn down). */
  private syncEditor(): void {
    if (!this.editor) return;
    const visible = this.previewRect && !this.previewHidden && !this.previewCutout && this.engine.running && this.engineState;
    this.editor.setRect(visible ? this.previewRect : null);
  }

  /**
   * Serializes preview updates; only the newest pending rects matter. The
   * renderer reports the rects again whenever the window's backing scale
   * changes (moved to another screen, or the screen's scaling changed):
   * displays are sized in physical pixels, so they get a new size (on macOS
   * the last picture stays up until the new one is ready). Outside studio
   * mode the program fills the preview rect; in studio mode the editable
   * preview takes it and the program moves to the program rect. `hide`
   * removes every display (minimized, or rebuilt for a new canvas).
   */
  private applyDisplays(hide = false): void {
    const studio = this.state.studioMode && !hide;
    const programRect = hide ? null : studio ? this.parked(this.programRect) : this.shownPreviewRect();
    const studioRect = studio ? this.shownPreviewRect() : null;
    this.previewQueue = this.previewQueue
      .then(async () => {
        if (!this.engine.running || !this.engineState) return;
        if (!studioRect) this.editor?.setRect(null);
        const scale = this.previewScale || screen.getDisplayMatching(this.window.getBounds()).scaleFactor;
        const alive = () => this.engine.running && this.engineState !== null && !this.window.isDestroyed();
        // Remove before adding, so the editable rect is never covered twice.
        const order = studioRect ? [this.programDisplay, this.studioDisplay] : [this.studioDisplay, this.programDisplay];
        let created = false;
        for (const display of order) {
          const rect = display === this.studioDisplay ? studioRect : programRect;
          // Studio mode before its program rect is known: leave the program where it is.
          if (display === this.programDisplay && studio && !rect) continue;
          created = (await display.show(rect, scale, alive)) || created;
          if (!alive()) return;
        }
        this.syncEditor();
        if (created) this.editor?.raise();
      })
      .catch((error: unknown) => {
        console.error("[studio] preview update failed", error);
        this.notify({ kind: "error", key: "errors.codes.preview-failed" });
      });
  }

  /** A rect moved off-screen while floating UI covers the preview. */
  private parked(rect: Rect | null): Rect | null {
    if (!rect || !this.previewHidden) return rect;
    return { ...rect, x: PREVIEW_PARK_OFFSET, y: PREVIEW_PARK_OFFSET };
  }

  // ----- studio mode and projectors -----------------------------------------

  /** The scene the editing UI works on: the preview scene in studio mode, otherwise the program scene. */
  private editingScene(): string | null {
    const program = this.engineState?.activeScene ?? null;
    return this.state.studioMode ? (this.previewScene ?? program) : program;
  }

  /** Puts the studio-mode preview on a scene that exists (or empties it when studio mode is off). */
  private async syncStudioPreview(): Promise<void> {
    if (!this.engine.running || !this.engineState) return;
    if (!this.state.studioMode) {
      this.previewScene = null;
      await this.engine.call("setStudioPreview", null);
      return;
    }
    const scenes = this.engineState.scenes.map((scene) => scene.name);
    const next = this.previewScene && scenes.includes(this.previewScene) ? this.previewScene : this.engineState.activeScene;
    await this.engine.call("setStudioPreview", next);
    this.previewScene = next;
  }

  private async setPreviewScene(name: string): Promise<void> {
    if (!this.engineState?.scenes.some((scene) => scene.name === name)) throw new Error("scene-not-found");
    await this.engine.call("setStudioPreview", name);
    this.previewScene = name;
    this.pushSnapshot();
  }

  private projectorContext() {
    const engine = this.engineState;
    const scenes = engine?.scenes ?? [];
    const pictureless = new Set(["microphone", "desktopAudio", "applicationAudio", "scene"]);
    const sources = new Set(scenes.flatMap((scene) => scene.items.filter((item) => !pictureless.has(item.kind)).map((item) => item.sourceName)));
    return {
      ready: this.engine.running && engine !== null,
      studioMode: this.state.studioMode,
      programScene: engine?.activeScene ?? null,
      previewScene: this.state.studioMode ? this.editingScene() : null,
      scenes: scenes.map((scene) => scene.name),
      sources: [...sources],
      aspect: this.state.video.baseWidth / this.state.video.baseHeight,
    };
  }

  // ----- destinations & accounts --------------------------------------------

  private saveDestination(draft: DestinationDraft): string {
    if (draft.platform !== "youtube" && draft.platform !== "twitch") throw new Error("invalid-platform");
    const id = draft.id ?? randomUUID();
    if (draft.id && this.isLive(draft.id)) throw new Error("destination-live");
    const existing = this.state.destinations.find((destination) => destination.id === id);
    if (draft.id && !existing) throw new Error("destination-not-found");

    const mode =
      draft.mode === "account" && draft.accountId && this.state.accounts.some((account) => account.id === draft.accountId && account.platform === draft.platform)
        ? "account"
        : "manual";
    if (draft.mode === "account" && mode !== "account") throw new Error("account-signed-out");
    // An account has one stream (key / ingest), so two destinations cannot share it.
    if (mode === "account" && this.state.destinations.some((destination) => destination.id !== id && destination.accountId === draft.accountId)) {
      throw new Error("account-in-use");
    }
    const server = (draft.server || PLATFORM_SPECS[draft.platform].defaultServer).trim();
    if (mode === "manual" && !/^rtmps?:\/\/\S+$/iu.test(server)) throw new Error("invalid-server");
    const key = draft.streamKey?.trim();
    if (mode === "manual" && !key && !hasSecret(secretNames.streamKey(id))) throw new Error("stream-key-missing");
    // A saved key is only ever sent to the server it was entered for: moving it to another host needs the key again.
    const hostOf = (url: string) => url.replace(/^rtmps?:\/\//iu, "").split(/[/:]/u)[0]?.toLowerCase() ?? "";
    if (mode === "manual" && !key && existing?.mode === "manual" && hostOf(existing.server) !== hostOf(server)) {
      throw new Error("stream-key-missing");
    }
    if (key) setSecret(secretNames.streamKey(id), key);

    const next: DestinationConfig = {
      id,
      platform: draft.platform,
      name: draft.name.trim().slice(0, 60) || PLATFORM_SPECS[draft.platform].platform,
      enabled: draft.enabled,
      mode,
      server,
      hasStreamKey: hasSecret(secretNames.streamKey(id)),
      accountId: mode === "account" ? draft.accountId : undefined,
      profile: clampProfile(draft.platform, { ...draft.profile, fps: this.state.video.fps }),
    };
    // A broadcast picked from another channel's schedule does not exist on this one.
    const info = this.state.broadcastInfo[id];
    if (existing && info?.youtubeBroadcastId && existing.accountId !== next.accountId) info.youtubeBroadcastId = undefined;
    if (existing) Object.assign(existing, next);
    else this.state.destinations.push(next);
    this.statuses.delete(id);
    this.persist();
    this.pushSnapshot();
    return id;
  }

  private upsertAccount(account: AccountRecord): void {
    const index = this.state.accounts.findIndex((entry) => entry.id === account.id);
    if (index >= 0) this.state.accounts[index] = { ...this.state.accounts[index], ...account } as AccountRecord;
    else this.state.accounts.push(account);
    // Signing in again fixes these failures, so their destinations read as ready.
    for (const destination of this.state.destinations) {
      if (destination.accountId === account.id && isSignInError(this.statuses.get(destination.id)?.errorKey)) this.statuses.delete(destination.id);
    }
    this.chat.sync();
    this.overlayData.sync();
    this.persist();
    this.pushSnapshot();
  }

  private accountFor(destination: DestinationConfig): AccountRecord | undefined {
    if (!destination.accountId) return undefined;
    return this.state.accounts.find((account) => account.id === destination.accountId);
  }

  // ----- permissions --------------------------------------------------------

  /**
   * Capture sources need OS access first; without it the engine captures
   * black frames or silence without any error.
   */
  private async ensureCapturePermission(kind: SourceKind): Promise<void> {
    const needed = ["camera", "captureCard", "blackmagic"].includes(kind) ? "camera" : kind === "microphone" ? "microphone" : ["display", "window", "application", "desktopAudio", "applicationAudio"].includes(kind) ? "screen" : null;
    if (!needed) return;
    const state = await requestPermission(needed);
    this.pushSnapshot();
    if (state !== "granted" && state !== "unsupported") throw new Error(`permission-${needed}-denied`);
  }

  // ----- snapshot -----------------------------------------------------------

  private snapshot(): StudioSnapshot {
    const engine = this.engineState;
    const accounts: AccountDTO[] = this.state.accounts.map(({ id, platform, displayName, channelId }) => ({ id, platform, displayName, channelId }));
    return {
      ready: engine !== null,
      engineErrorKey: this.engineErrorKey ? `errors.codes.${this.engineErrorKey}` : undefined,
      scenes: engine?.scenes ?? [],
      availableSourceKinds: engine?.availableSourceKinds ?? [],
      activeScene: this.editingScene(),
      audio: engine?.audio ?? [],
      missingAudio: engine?.missingAudio ?? [],
      video: this.state.video,
      encoders: engine?.encoders ?? [],
      selectedEncoder: this.state.encoder ?? "",
      destinations: this.state.destinations.map((destination) => ({ ...destination, hasStreamKey: hasSecret(secretNames.streamKey(destination.id)) })),
      destinationStatus: [...this.statuses.values()],
      recording: engine?.recording ?? { active: false },
      recordingFolder: this.recordingFolder(),
      preferences: this.state.preferences,
      advanced: this.state.advanced,
      setupPending: !this.state.setupCompleted,
      screenRecording: this.screenRecorder.state,
      accounts,
      session: this.account.sessionStatus(),
      live: this.live,
      platformsConfigured: { twitch: twitch.twitchConfigured(), youtube: youtube.youtubeConfigured() },
      permissions: permissionSnapshot(),
      overlayData: this.overlayData.status(),
      transition: this.state.transition,
      availableTransitions: availablePresets(engine?.transitionTypes ?? []).map((preset) => preset.id),
      virtualCamera: {
        availability: virtualCameraAvailability(this.virtualCameraProbe),
        active: engine?.virtualCameraActive ?? false,
        scene: this.state.virtualCamera.scene,
      },
      selectedItemId: this.selectedItemId,
      canvasHistory: { canUndo: this.canvasHistory.canUndo, canRedo: this.canvasHistory.canRedo },
      replayBuffer: engine?.replay ?? { active: false },
      hotkeys: { bindings: this.state.hotkeys, ...this.hotkeys.status() },
      workspace: {
        collections: this.state.collections,
        profiles: this.state.profiles,
        switching: this.workspace.switching,
        audioFormat: this.state.audioFormat ?? this.engineAudioFormat ?? DEFAULT_AUDIO_FORMAT,
        recordingTracks: this.state.recordingTracks,
      },
      studioMode: { enabled: this.state.studioMode, programScene: engine?.activeScene ?? null },
    };
  }

  requestQuitConfirmation(): void {
    this.send(IPC.quitRequest, null);
  }

  private notify(notice: Notice): void {
    this.send(IPC.notice, notice);
  }

  /** Without the microphone check a Bluetooth headset may be opened in its call mode; told once per session. */
  private notifyMicrophoneCheckFailed(): void {
    if (this.microphoneCheckNoticeShown) return;
    this.microphoneCheckNoticeShown = true;
    this.notify({ kind: "error", key: "notices.microphoneCheckFailed" });
  }

  private send(channel: string, payload: unknown): void {
    if (!this.window.isDestroyed()) this.window.webContents.send(channel, payload);
    // The preview editor only needs state updates.
    if (channel === IPC.snapshot) this.editor?.webContents?.send(channel, payload);
  }

  // ----- helpers ------------------------------------------------------------

  private async refreshState(): Promise<void> {
    this.engineState = await this.engine.call("state");
    // The preview scene may be gone (removed), or be another object with the
    // same name (another collection loaded): point the preview at it again.
    if (this.state.studioMode) await this.syncStudioPreview();
    this.syncHotkeys();
    this.pushSnapshot();
  }

  // ----- hotkeys, instant replay, auto-record -------------------------------

  /** Registers the combos whose scene or audio source exists right now. */
  private syncHotkeys(): void {
    const scenes = new Set(this.engineState?.scenes.map((scene) => scene.name) ?? []);
    const audio = new Set(this.engineState?.audio.map((source) => source.name) ?? []);
    const effective = Object.fromEntries(
      Object.entries(this.state.hotkeys).filter(([action]) => {
        const parsed = parseHotkeyAction(action);
        if (!parsed) return false;
        if (!("target" in parsed)) return true;
        return parsed.kind === "scene" ? scenes.has(parsed.target) : audio.has(parsed.target);
      }),
    );
    this.hotkeys.apply(effective);
  }

  private renameHotkeys(kinds: readonly TargetHotkeyKind[], from: string, to: string): void {
    const next = renameHotkeyTarget(this.state.hotkeys, kinds, from, to.trim());
    if (next === this.state.hotkeys) return;
    this.state.hotkeys = next;
    this.persist();
    this.syncHotkeys();
    this.pushSnapshot();
  }

  private runHotkey(action: string): void {
    const parsed = parseHotkeyAction(action);
    if (!parsed || !this.engineState || this.shuttingDown) return;
    const task = async (): Promise<void> => {
      switch (parsed.kind) {
        case "goLive":
          return this.hotkeyGoLive();
        case "endStream": {
          const ids = [...this.statuses.values()].filter((status) => ACTIVE_STATES.has(status.state)).map((status) => status.id);
          if (ids.length > 0) await this.api.endStream(ids);
          return;
        }
        case "toggleRecording":
          return this.engineState?.recording.active ? this.api.stopRecording() : this.api.startRecording();
        case "saveReplay":
          return this.api.saveReplay();
        case "transition":
          return this.api.studioTransition(null);
        case "toggleVirtualCamera":
          return this.engineState?.virtualCameraActive ? this.api.stopVirtualCamera() : this.api.startVirtualCamera();
        case "scene":
          return this.api.setActiveScene(parsed.target);
        case "mute": {
          const source = this.engineState?.audio.find((entry) => entry.name === parsed.target);
          if (source) await this.api.setMuted(source.name, !source.muted);
          return;
        }
        default:
          return;
      }
    };
    task().catch((error: unknown) => this.hotkeyFailed(parsed.kind, error));
  }

  /** Hotkeys have no dialog of their own: the failure is logged and shown as a notice. */
  private hotkeyFailed(kind: string, error: unknown): void {
    console.error(`[studio] hotkey ${kind} failed`, error);
    this.notify({ kind: "error", key: `errors.codes.${errorKey(error)}` });
  }

  private holdHotkey(action: string, down: boolean): void {
    const parsed = parseHotkeyAction(action);
    if (!parsed || !("target" in parsed) || !this.engineState || this.shuttingDown) return;
    if (parsed.kind !== "pushToTalk" && parsed.kind !== "pushToMute") return;
    const muted = parsed.kind === "pushToTalk" ? !down : down;
    // A source without a mixer row (in a scene not shown) has no quick path; the regular mute still reaches it.
    const listed = this.engineState.audio.some((entry) => entry.name === parsed.target);
    (listed ? this.setTalkMuted(parsed.target, muted) : this.api.setMuted(parsed.target, muted)).catch((error: unknown) => this.hotkeyFailed(parsed.kind, error));
  }

  /** Goes live on every enabled destination that is ready; the hotkey itself is the confirmation. */
  private async hotkeyGoLive(): Promise<void> {
    const ids = this.state.destinations.filter((destination) => destination.enabled && !this.isLive(destination.id)).map((destination) => destination.id);
    if (ids.length === 0) return;
    const check = await this.checkStream(ids);
    for (const issue of check.issues) {
      if (!issue.blocking) continue;
      const destination = this.state.destinations.find((entry) => entry.id === issue.destinationId);
      this.notify({ kind: "error", key: issue.key, values: { name: destination?.name ?? "" } });
    }
    if (check.readyDestinationIds.length > 0) await this.api.goLive(check.readyDestinationIds);
  }

  /** Asks the engine whether the virtual camera can start; never installs anything. */
  private async probeVirtualCamera(): Promise<VirtualCameraProbe | null> {
    if (!this.engine.running || !this.engineState || this.shuttingDown) return this.virtualCameraProbe;
    try {
      this.virtualCameraProbe = await this.engine.call("virtualCameraProbe");
    } catch (error) {
      console.warn("[studio] virtual camera check failed", error);
    }
    this.pushSnapshot();
    return this.virtualCameraProbe;
  }

  /** Runs, restarts or stops instant replay to match the preferences. */
  private async syncReplay(): Promise<void> {
    if (!this.engine.running || !this.engineState || this.shuttingDown) return;
    const prefs = this.state.preferences;
    const folder = this.recordingFolder();
    const folderMissing = prefs.replayBufferEnabled && Boolean(this.state.encoder) && !existsSync(folder);
    // Instant replay is on but cannot run without its folder: say so once, instead of quietly switching it off.
    if (folderMissing && !this.replayFolderNoticeShown) {
      this.replayFolderNoticeShown = true;
      console.warn("[studio] instant replay is paused: the recording folder is missing");
      this.notify({ kind: "error", key: "errors.codes.recording-folder-missing" });
    }
    if (!folderMissing) this.replayFolderNoticeShown = false;
    const options =
      prefs.replayBufferEnabled && this.state.encoder && !folderMissing
        ? { folder, format: prefs.recordingFormat, bitrateKbps: prefs.recordingBitrateKbps, seconds: prefs.replayBufferSeconds }
        : null;
    try {
      await this.engine.call("configureReplay", this.state.encoder ?? "", options);
    } catch (error) {
      console.error("[studio] instant replay could not be updated", error);
      this.notify({ kind: "error", key: "errors.output.replayFailed" });
    }
  }

  private async autoStartRecording(): Promise<void> {
    if (!this.state.preferences.autoRecord || this.engineState?.recording.active || !this.isStreaming()) return;
    try {
      await this.api.startRecording();
      this.markAutoRecording();
    } catch (error) {
      console.error("[studio] automatic recording failed to start", error);
      this.notify({ kind: "error", key: `errors.codes.${errorKey(error)}` });
    }
  }

  private replayFolderNoticeShown = false;

  /** The recording just started belongs to the stream; a stream that ended while it was starting ends it at once. */
  private markAutoRecording(): void {
    this.autoRecording = true;
    if (!this.isStreaming()) this.autoStopRecording();
  }

  private autoStopRecording(): void {
    if (!this.autoRecording || this.state.preferences.keepRecordingAfterStream || !this.engineState?.recording.active) return;
    this.autoRecording = false;
    this.engine.call("stopRecording").catch((error: unknown) => {
      // Still recording: the user is told and can stop it from the controls; the next stream end tries again.
      console.error("[studio] automatic recording failed to stop", error);
      this.autoRecording = true;
      this.notify({ kind: "error", key: "errors.codes.recording-stop-failed" });
    });
  }

  private isStreaming(): boolean {
    return [...this.statuses.values()].some((status) => ACTIVE_STATES.has(status.state));
  }

  private async mutate<T>(call: () => Promise<T>): Promise<T> {
    const result = await call();
    await this.refreshState();
    this.persist();
    return result;
  }

  private inCanvasQueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.canvasQueue.then(task);
    // The caller gets the failure through `run`; the queue only waits for it to settle.
    this.canvasQueue = run.catch(() => undefined);
    return run;
  }

  /** Applies a canvas edit and records it as one undo step. */
  private canvasEdit(scene: string, itemId: number, apply: () => Promise<void>): Promise<void> {
    return this.inCanvasQueue(async () => {
      const before = this.canvasHistory.takeDrag(scene, itemId) ?? (await this.engine.call("getItemPlacement", scene, itemId));
      await this.mutate(async () => {
        await apply();
        this.canvasHistory.record({ scene, itemId, before, after: await this.engine.call("getItemPlacement", scene, itemId) });
      });
    });
  }

  /** Undoes or redoes the newest canvas edit whose item still exists. */
  private async stepCanvas(direction: "undo" | "redo"): Promise<void> {
    const changed = await this.canvasHistory.step(direction, (scene, itemId, placement) => this.engine.call("setItemPlacement", scene, itemId, placement));
    if (!changed) {
      this.pushSnapshot();
      return;
    }
    await this.refreshState();
    this.persist();
  }

  private isLive(destinationId: string): boolean {
    const state = this.statuses.get(destinationId)?.state;
    return Boolean(state && ACTIVE_STATES.has(state));
  }

  private ensureEncoder(): void {
    const available = this.engineState?.encoders ?? [];
    if (!available.some((encoder) => encoder.id === this.state.encoder)) {
      this.state.encoder = available.find((encoder) => encoder.hardware)?.id ?? available[0]?.id ?? null;
      this.persist();
    }
  }

  /**
   * A volume slider sends many values per second, so only the fader changes: no full engine state refresh,
   * which would queue slow engine work ahead of other actions. The change is saved with the next save.
   */
  private async setVolume(source: string, deflection: number): Promise<void> {
    if (!Number.isFinite(deflection)) throw new Error("invalid-request");
    await this.engine.call("setVolume", source, deflection);
    const entry = this.engineState?.audio.find((item) => item.name === source);
    if (entry) {
      entry.deflection = Math.min(1, Math.max(0, deflection));
      this.pushSnapshot();
    } else {
      // A source that only exists in a scene not shown yet has no mixer row; refresh once to be exact.
      await this.refreshState();
    }
    this.persist();
  }

  /**
   * Push-to-talk / push-to-mute (hotkeys): flips a source's mute without
   * closing a microphone's device, refreshing all state or saving, so it is
   * cheap enough for every key press and release.
   */
  async setTalkMuted(source: string, muted: boolean): Promise<void> {
    const entry = this.engineState?.audio.find((item) => item.name === source);
    if (!entry) throw new Error("source-not-found");
    if (!muted && entry.microphone) await this.ensureCapturePermission("microphone");
    await this.engine.call("setTalkMuted", source, muted);
    if (entry.muted !== muted) {
      entry.muted = muted;
      this.pushSnapshot();
    }
  }

  /** Devices for a mixer row; a muted microphone's devices are listed without opening it where possible. */
  private async listAudioDevices(source: string): Promise<AudioDeviceChoice | null> {
    const result = await this.engine.call("audioDevices", source, false);
    if (!result || !("closed" in result)) return result;
    const devices = await listMicrophones(helperPath("audio-inputs"));
    if (devices.ok && devices.value.length > 0) {
      return { current: result.current, options: [{ value: "default", label: "" }, ...devices.value.map((device) => ({ value: device.uid, label: device.name }))] };
    }
    // Falls back to listing with the device open, which can switch a Bluetooth headset to its call mode.
    if (!devices.ok) this.notifyMicrophoneCheckFailed();
    return this.engine.call("audioDevices", source, true) as Promise<AudioDeviceChoice | null>;
  }

  private encoderId(): string {
    if (!this.state.encoder) throw new Error("encoder-unavailable");
    return this.state.encoder;
  }

  /** Holds a sleep blocker while streaming or recording, when the user wants it. */
  private syncKeepAwake(): void {
    const want = this.busy && this.state.preferences.keepAwakeWhileLive && !this.shuttingDown;
    if (want && this.keepAwakeId === null) this.keepAwakeId = powerSaveBlocker.start("prevent-display-sleep");
    if (!want && this.keepAwakeId !== null) {
      if (powerSaveBlocker.isStarted(this.keepAwakeId)) powerSaveBlocker.stop(this.keepAwakeId);
      this.keepAwakeId = null;
    }
  }

  private recordingFolder(): string {
    return this.state.recordingFolder ?? app.getPath("videos");
  }

  private requireDestination(id: string): DestinationConfig {
    const destination = this.state.destinations.find((entry) => entry.id === id);
    if (!destination) throw new Error("destination-not-found");
    return destination;
  }

  private loadState(): PersistedState {
    const saved = readJson<Partial<PersistedState>>(STATE_FILE, {}, isReadableState);
    return {
      version: 1,
      video: saved.video ? sanitizeVideo(saved.video) : DEFAULT_VIDEO,
      encoder: saved.encoder ?? null,
      recordingFolder: saved.recordingFolder ?? null,
      preferences: sanitizePreferences({ ...DEFAULT_PREFERENCES, ...saved.preferences }),
      destinations: saved.destinations ?? [],
      broadcastInfo: saved.broadcastInfo ?? {},
      accounts: saved.accounts ?? [],
      accountOwner: typeof saved.accountOwner === "string" ? saved.accountOwner : null,
      collection: saved.collection ? sanitizeCollection(saved.collection) : null,
      overlayPort: saved.overlayPort ?? DEFAULT_OVERLAY_PORT,
      transition: sanitizeTransition(saved.transition),
      hotkeys: sanitizeHotkeys(saved.hotkeys),
      advanced: sanitizeAdvanced({ ...DEFAULT_ADVANCED_STREAM, ...saved.advanced }),
      // Only a brand-new install (no saved state) sees the first-run setup.
      setupCompleted: typeof saved.setupCompleted === "boolean" ? saved.setupCompleted : Object.keys(saved).length > 0,
      monitoringDevice: typeof saved.monitoringDevice === "string" && saved.monitoringDevice ? saved.monitoringDevice : null,
      virtualCamera: { scene: typeof saved.virtualCamera?.scene === "string" && saved.virtualCamera.scene ? saved.virtualCamera.scene : null },
      studioMode: saved.studioMode === true,
      // Older files get one collection (the one above) and one profile (the settings above).
      ...migrateWorkspace(saved as Record<string, unknown>, randomUUID),
    };
  }

  /** Keeps the previous version too, restored if this one is ever unreadable. */
  private writeState(): void {
    writeJson(STATE_FILE, this.state, { backup: true });
  }

  private async saveNow(): Promise<void> {
    // Only replace the saved collection with one the engine actually produced.
    let unread: Error | null = null;
    if (this.engine.running && this.engineState) {
      try {
        this.state.collection = await this.engine.call("saveCollection");
      } catch (error) {
        unread = new Error("scene-save-failed", { cause: error });
      }
    }
    // Settings are still written when the scenes could not be read; they keep their last saved version.
    this.writeState();
    // The caller logs this and tells the user that the latest scene changes are not saved.
    if (unread) throw unread;
  }
}

/** Saved state the studio can use as it is: an object whose scene collection, if any, can be loaded. */
function isReadableState(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { collection } = value as { collection?: unknown };
  return !collection || sanitizeCollection(collection) !== null;
}

/** A stinger's video must still exist; other transitions need no file. */
function stingerFileOk(choice: TransitionChoice): boolean {
  return !choice.stinger || isFile(choice.stinger.path);
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export function vendorRoot(): string {
  return app.isPackaged ? path.join(process.resourcesPath, "vendor") : path.join(app.getAppPath(), "vendor");
}

function sanitizeVideo(settings: VideoSettings): VideoSettings {
  const even = (value: number, fallback: number) => {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n) || n < 128 || n > 7680) return fallback;
    return n - (n % 2);
  };
  const fps = [24, 25, 30, 48, 50, 60].includes(Number(settings.fps)) ? Number(settings.fps) : 30;
  return {
    baseWidth: even(settings.baseWidth, 1920),
    baseHeight: even(settings.baseHeight, 1080),
    outputWidth: even(settings.outputWidth, 1920),
    outputHeight: even(settings.outputHeight, 1080),
    scaleFilter: SCALE_FILTERS.includes(settings.scaleFilter) ? settings.scaleFilter : "bicubic",
    // Fractional and custom frame rates, color format/space/range (Settings › Video › Advanced).
    ...sanitizeVideoFormat(settings, fps),
  };
}

function sanitizePreferences(value: StudioPreferences): StudioPreferences {
  const bitrate = Math.round(Number(value.recordingBitrateKbps));
  return {
    recordingFormat: RECORDING_FORMATS.includes(value.recordingFormat) ? value.recordingFormat : DEFAULT_PREFERENCES.recordingFormat,
    recordingBitrateKbps:
      Number.isFinite(bitrate) && bitrate >= RECORDING_BITRATE_RANGE.min && bitrate <= RECORDING_BITRATE_RANGE.max
        ? bitrate
        : DEFAULT_PREFERENCES.recordingBitrateKbps,
    confirmGoLive: typeof value.confirmGoLive === "boolean" ? value.confirmGoLive : DEFAULT_PREFERENCES.confirmGoLive,
    confirmEndStream: typeof value.confirmEndStream === "boolean" ? value.confirmEndStream : DEFAULT_PREFERENCES.confirmEndStream,
    keepAwakeWhileLive: typeof value.keepAwakeWhileLive === "boolean" ? value.keepAwakeWhileLive : DEFAULT_PREFERENCES.keepAwakeWhileLive,
    ...sanitizeCapturePreferences(value),
  };
}

function sanitizeAdvanced(value: AdvancedStreamSettings): AdvancedStreamSettings {
  const whole = (input: unknown, range: { min: number; max: number }, fallback: number) => {
    const n = Math.round(Number(input));
    return Number.isFinite(n) && n >= range.min && n <= range.max ? n : fallback;
  };
  return {
    streamDelaySec: whole(value.streamDelaySec, ADVANCED_STREAM_RANGES.streamDelaySec, DEFAULT_ADVANCED_STREAM.streamDelaySec),
    reconnectDelaySec: whole(value.reconnectDelaySec, ADVANCED_STREAM_RANGES.reconnectDelaySec, DEFAULT_ADVANCED_STREAM.reconnectDelaySec),
    reconnectMaxRetries: whole(value.reconnectMaxRetries, ADVANCED_STREAM_RANGES.reconnectMaxRetries, DEFAULT_ADVANCED_STREAM.reconnectMaxRetries),
  };
}

/** Opens a folder in the file manager; a missing folder or a failed open is an error the page shows. */
async function openFolder(folder: string | null): Promise<void> {
  if (!folder) throw new Error("folder-open-failed");
  const failure = await shell.openPath(folder);
  if (failure) {
    console.error("[studio] folder could not be opened", failure);
    throw new Error("folder-open-failed");
  }
}

/** Error codes are kebab-case strings thrown by the main process modules. */
export function errorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return /^[a-z0-9]+(-[a-z0-9]+)*$/u.test(message) ? message : "generic";
}

/** Converts an OBS file filter ("Images (*.png *.jpg);;All (*.*)") to Electron filters. */
function parseObsFilter(filter: string | undefined): Electron.FileFilter[] | undefined {
  if (!filter) return undefined;
  const filters = filter
    .split(";;")
    .map((part) => {
      const match = /^(.*?)\s*\(([^)]*)\)\s*$/u.exec(part.trim());
      if (!match) return null;
      const extensions = match[2]
        .split(/\s+/u)
        .map((pattern) => pattern.replace(/^\*\./u, ""))
        .filter((extension) => extension && extension !== "*");
      return { name: match[1] || "Files", extensions: extensions.length ? extensions : ["*"] };
    })
    .filter((entry): entry is Electron.FileFilter => entry !== null);
  return filters.length ? filters : undefined;
}

function callbackPage(ok: boolean): string {
  // Minimal page shown in the browser after sign-in; the app shows the result.
  const symbol = ok ? "&#10003;" : "&#10007;";
  return `<!doctype html><html><head><meta charset="utf-8"><title>SEENALYZE STUDIO</title></head><body style="font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0;background:#000;color:#fff;font-size:48px">${symbol}</body></html>`;
}
