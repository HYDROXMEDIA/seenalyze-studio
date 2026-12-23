import electronUpdater from "electron-updater";
import { UPDATES_IPC } from "../shared/updates";
import { AppUpdates } from "./updates";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, ipcMain, nativeTheme, screen, session, shell } from "electron";
import { IPC, STUDIO_ERROR_PREFIX, STUDIO_METHODS, type StudioMethod } from "../shared/ipc";
import { STUDIO_TITLE_BAR, trafficLightPosition } from "../shared/window-chrome";
import { setVendorRoot } from "./engine/osn";
import { appendLog, flushAppLog, installAppLog } from "./log";
import { PREVIEW_EDITOR_HASH, PREVIEW_EDITOR_METHODS, PreviewEditorWindow } from "./preview-editor-window";
import { PROJECTOR_HASH } from "./projectors";
import { registerMediaScheme } from "./screen-recording";
import { STUDIO_SCHEME } from "./seenalyze/account";
import { applyPendingErase, type EraseResult } from "./storage";
import { errorKey, Studio, vendorRoot } from "./studio";
import { releaseTrafficLightRoomInFullScreen } from "./window-chrome";
import { initialBounds, keepWindowOnScreen, minimumSizeFor } from "./window-fit";

installAppLog();

let mainWindow: BrowserWindow | null = null;
let previewEditor: PreviewEditorWindow | null = null;
let studio: Studio | null = null;
let quitting = false;
let shutdownStarted = false;

const DEV_URL = process.env.ELECTRON_RENDERER_URL;
const PRELOAD = path.join(__dirname, "../preload/index.js");
const PROJECTOR_PRELOAD = path.join(__dirname, "../preload/projector.js");

function loadRenderer(window: BrowserWindow, hash?: string): void {
  if (DEV_URL) window.loadURL(hash ? `${DEV_URL}#${hash}` : DEV_URL);
  else window.loadFile(path.join(__dirname, "../renderer/index.html"), hash ? { hash } : undefined);
}

function createWindow(): BrowserWindow {
  // Sized to the screen it opens on, so small and portrait screens never push it off-screen.
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const minimum = minimumSizeFor(workArea);
  const window = new BrowserWindow({
    ...initialBounds(workArea),
    minWidth: minimum.width,
    minHeight: minimum.height,
    show: false,
    title: "SEENALYZE STUDIO",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
    // macOS draws its window buttons inside the header (`Header.tsx`), centred on it.
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: trafficLightPosition(STUDIO_TITLE_BAR) } : {}),
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  window.once("ready-to-show", () => window.show());
  keepWindowOnScreen(window, screen);
  releaseTrafficLightRoomInFullScreen(window);

  // The app never navigates away from its own UI and never opens child windows.
  window.webContents.on("will-navigate", (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url).catch((error: unknown) => console.error(error));
    return { action: "deny" };
  });

  // Renderer errors go to the app log; a broken screen otherwise leaves no trace.
  window.webContents.on("console-message", (event) => {
    if (event.level === "error") appendLog("error", `[renderer] ${event.message}`);
  });
  if (DEV_URL) {
    // Surface renderer logs in the terminal during development.
    window.webContents.on("console-message", (event) => console.log(`[renderer] ${event.message}`));
  }
  loadRenderer(window);
  return window;
}

const RENDERER_PAGE = pathToFileURL(path.join(__dirname, "../renderer/index.html")).href;

// Only the app's own page counts: any other file (for example one dropped on the window) must never
// get the studio API.
function isAppUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    // Not a URL at all (for example an empty frame URL), so it is not the app page.
    return false;
  }
  if (DEV_URL) return parsed.origin === new URL(DEV_URL).origin;
  parsed.hash = "";
  parsed.search = "";
  return parsed.href === RENDERER_PAGE;
}

function registerIpc(): void {
  const allowed = new Set<string>(STUDIO_METHODS);
  ipcMain.handle(IPC.invoke, async (event, method: unknown, args: unknown) => {
    const fromMain = Boolean(mainWindow && event.sender === mainWindow.webContents);
    // The macOS preview editor window may only read state and edit the selection/transforms.
    const fromEditor = Boolean(previewEditor && event.sender === previewEditor.webContents);
    if ((!fromMain && !fromEditor) || !isAppUrl(event.senderFrame?.url ?? "")) {
      throw new Error(`${STUDIO_ERROR_PREFIX}forbidden`);
    }
    if (typeof method !== "string" || !allowed.has(method) || !Array.isArray(args)) {
      throw new Error(`${STUDIO_ERROR_PREFIX}invalid-request`);
    }
    if (fromEditor && !PREVIEW_EDITOR_METHODS.has(method)) {
      throw new Error(`${STUDIO_ERROR_PREFIX}forbidden`);
    }
    if (!studio) throw new Error(`${STUDIO_ERROR_PREFIX}engine-not-ready`);
    const handler = studio.api[method as StudioMethod] as (...params: unknown[]) => Promise<unknown>;
    try {
      return await handler(...args);
    } catch (error) {
      console.error(`[ipc] ${method} failed`, error);
      throw new Error(`${STUDIO_ERROR_PREFIX}${errorKey(error)}`, { cause: error });
    }
  });
}

function lockDownPermissions(): void {
  // Capture devices are opened by the engine, never by the studio UI. The
  // screen-recording picker, camera bubble and built-in recorder are the only
  // pages that may use the camera, microphone or screen directly.
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(permission === "media" && studio?.screenRecorder.allowsMedia(webContents) === true);
  });
}

// The recording editor reads its videos through a private scheme.
registerMediaScheme();

// One app instance: a second launch focuses the existing window instead.
// App links (seenalyze-studio://…) bring account sign-in back from the browser.
// In development the Electron binary needs the app path to relaunch correctly.
if (process.defaultApp && process.argv[1]) app.setAsDefaultProtocolClient(STUDIO_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
else app.setAsDefaultProtocolClient(STUDIO_SCHEME);

const pendingLinks: string[] = [];
function handleAppLink(link: string): void {
  if (!studio) {
    pendingLinks.push(link);
    return;
  }
  studio.account.handleCallback(link);
}

// macOS delivers links through open-url (also before the app is ready).
app.on("open-url", (event, link) => {
  event.preventDefault();
  handleAppLink(link);
});

const hasInstanceLock = app.requestSingleInstanceLock();
if (!hasInstanceLock) {
  app.quit();
} else {
  // Windows/Linux pass the link as an argument when it starts the app.
  const launchLink = process.argv.find((arg) => arg.startsWith(`${STUDIO_SCHEME}://`));
  if (launchLink) pendingLinks.push(launchLink);
  // Windows delivers links as an argument to a second launch.
  app.on("second-instance", (_event, argv) => {
    const link = argv.find((arg) => arg.startsWith(`${STUDIO_SCHEME}://`));
    if (link) handleAppLink(link);
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

function registerUpdates(): void {
  // Development and unpackaged runs never update themselves.
  const updates = new AppUpdates(app.isPackaged ? electronUpdater.autoUpdater : null, app.getVersion(), (state) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(UPDATES_IPC.state, state);
  });
  const handle = (channel: string, run: () => unknown) =>
    ipcMain.handle(channel, (event) => {
      if (!mainWindow || event.sender !== mainWindow.webContents || !isAppUrl(event.senderFrame?.url ?? "")) {
        throw new Error(`${STUDIO_ERROR_PREFIX}forbidden`);
      }
      return run();
    });
  handle(UPDATES_IPC.get, () => updates.snapshot());
  handle(UPDATES_IPC.check, () => updates.check());
  // Installing quits the app, which asks first while a stream or recording is running.
  handle(UPDATES_IPC.install, () => updates.install());
  updates.start();
}

app.whenReady().then(async () => {
  if (!hasInstanceLock) return;
  // A reset requested from Settings is carried out before anything reads saved data.
  let eraseResult: EraseResult;
  try {
    eraseResult = await applyPendingErase(app.getPath("userData"));
  } catch (error) {
    console.error("[app] pending erase of local data could not be carried out", error);
    eraseResult = { erased: false, failed: ["erase-request"] };
  }
  setVendorRoot(vendorRoot());
  lockDownPermissions();
  registerIpc();
  mainWindow = createWindow();
  registerUpdates();
  if (process.platform === "darwin") {
    previewEditor = new PreviewEditorWindow(mainWindow, {
      preload: PRELOAD,
      load: (window) => {
        window.webContents.on("console-message", (event) => {
          if (event.level === "error") appendLog("error", `[preview-editor] ${event.message}`);
        });
        loadRenderer(window, PREVIEW_EDITOR_HASH);
      },
    });
  }
  studio = new Studio(
    mainWindow,
    () => {
      quitting = true;
      app.quit();
    },
    previewEditor,
    {
      preload: PROJECTOR_PRELOAD,
      load: (window) => {
        window.webContents.on("console-message", (event) => {
          if (event.level === "error") appendLog("error", `[projector] ${event.message}`);
        });
        loadRenderer(window, PROJECTOR_HASH);
      },
      isAppUrl,
    },
  );
  if (eraseResult.erased || eraseResult.failed.length > 0) studio.reportErase(eraseResult);
  mainWindow.webContents.once("did-finish-load", () => void studio?.start());
  for (const link of pendingLinks.splice(0)) handleAppLink(link);

  mainWindow.on("close", (event) => {
    appendLog("info", `window close requested (quitting=${quitting}, busy=${studio?.busy ?? false})`);
    if (quitting || !studio?.busy) return;
    event.preventDefault();
    studio.requestQuitConfirmation();
  });
  // Recording editors may still be open; the studio window going away ends the app.
  mainWindow.on("closed", () => app.quit());
}).catch((error: unknown) => {
  // Fail loudly: a half-started app would show an empty window.
  console.error("[app] startup failed", error);
  flushAppLog();
  app.exit(1);
});

app.on("before-quit", (event) => {
  if (!quitting && studio?.busy) {
    event.preventDefault();
    studio.requestQuitConfirmation();
    return;
  }
  quitting = true;
  if (!studio || shutdownStarted) return;
  // Engine teardown is asynchronous; finish it (bounded) before exiting.
  event.preventDefault();
  shutdownStarted = true;
  const current = studio;
  studio = null;
  current
    .shutdown()
    .catch((error: unknown) => console.error("[app] shutdown failed", error))
    .finally(() => {
      flushAppLog();
      app.exit(0);
    });
});

app.on("window-all-closed", () => {
  app.quit();
});
