// Headless check for canvas and scene editing against the real engine:
// renaming back, undo across a rename, centering, duplicating with volume and
// removing renamed sources; then quits and checks no engine host is left over.
// Uses a hidden window and a throwaway user-data folder (not real app data).
//   bun run check:editing

import { execSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, BrowserWindow } from "electron";
import { Studio } from "../src/main/studio";
import { boundingBox } from "../src/shared/transform-geometry";

const dataDir = mkdtempSync(path.join(os.tmpdir(), "seenalyze-editing-check-"));
app.setPath("userData", dataDir);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  let failed = false;
  const check = (label: string, ok: boolean) => {
    console.log(`[check] ${ok ? "ok  " : "FAIL"} ${label}`);
    if (!ok) failed = true;
  };
  const window = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { sandbox: true } });
  const studio = new Studio(window, () => undefined);
  const snapshot = () => studio.api.getSnapshot();
  const items = async (scene: string) => (await snapshot()).scenes.find((entry) => entry.name === scene)?.items ?? [];
  try {
    await studio.start();
    const first = await snapshot();
    if (!first.ready) throw new Error(`engine not ready: ${first.engineErrorKey ?? "unknown"}`);
    const main = first.activeScene as string;

    await studio.api.createScene("Alpha");
    await studio.api.addSource("Alpha", "color", "Picture");
    const [picture] = await items("Alpha");
    const { baseWidth, baseHeight } = first.video;

    await studio.api.patchItemTransform("Alpha", picture.id, { scale: { x: -0.5, y: 0.5 }, crop: { left: 200, top: 0, right: 0, bottom: 100 }, rotation: 90 }, true);
    await studio.api.applyTransform("Alpha", picture.id, "center");
    const shown = (await items("Alpha"))[0].transform;
    const box = shown ? boundingBox(shown) : { left: 0, right: 0, top: 0, bottom: 0 };
    check("a cropped, mirrored and rotated picture is centered", Math.abs(box.left + box.right - baseWidth) < 1 && Math.abs(box.top + box.bottom - baseHeight) < 1);

    await studio.api.renameScene("Alpha", "Beta");
    await studio.api.undoCanvas();
    await studio.api.undoCanvas();
    const undone = (await items("Beta"))[0].transform;
    check("edits made before a rename can be undone after it", undone?.rotation === 0 && !(await snapshot()).canvasHistory.canUndo);
    await studio.api.renameScene("Beta", "Alpha");
    check("a scene takes its old name back", (await items("Alpha")).length === 1);

    await studio.api.renameSource("Picture", "Photo");
    await studio.api.renameSource("Photo", "Picture");
    check("a source takes its old name back", (await items("Alpha"))[0].sourceName === "Picture");

    await studio.api.renameSource("Picture", "Photo");
    await studio.api.removeSceneItem("Alpha", (await items("Alpha"))[0].id);
    await studio.api.addSource("Alpha", "color", "Picture");
    check("the name of a removed source is free again", (await items("Alpha"))[0].sourceName === "Picture");

    await studio.api.duplicateSceneItem("Alpha", (await items("Alpha"))[0].id);
    check("a source can be duplicated", (await items("Alpha")).length === 2);

    await studio.api.renameScene("Alpha", "Beta");
    await studio.api.removeScene("Beta");
    await studio.api.createScene("Alpha");
    check("the name of a removed scene is free again", (await snapshot()).scenes.some((scene) => scene.name === "Alpha"));
    await studio.api.setActiveScene("Alpha");
    await wait(500);
    check("the reused scene can be shown", (await snapshot()).activeScene === "Alpha");
    await studio.api.setActiveScene(main);
  } catch (error) {
    console.error("[check] error", error);
    failed = true;
  }

  const quitStart = Date.now();
  await studio.shutdown();
  const quitMs = Date.now() - quitStart;
  check(`quit in ${quitMs}ms`, quitMs < 10_000);
  let leftover = "";
  for (let attempt = 0; attempt < 20; attempt++) {
    leftover = execSync("pgrep -f 'obs64 seenalyze-studio-' || true").toString().trim();
    if (!leftover) break;
    await wait(250);
  }
  check("no engine process left over", !leftover);
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  app.exit(failed ? 1 : 0);
}).catch((error: unknown) => {
  console.error("[check] failed to start", error);
  app.exit(1);
});
