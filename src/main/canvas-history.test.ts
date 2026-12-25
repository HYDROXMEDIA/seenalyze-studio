import { describe, expect, test } from "bun:test";
import type { ItemPlacement } from "../shared/types";
import { CanvasHistory } from "./canvas-history";

function at(x: number): ItemPlacement {
  return {
    position: { x, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, alignment: 5, boundsType: 0, boundsAlignment: 0,
    bounds: { x: 0, y: 0 }, crop: { left: 0, top: 0, right: 0, bottom: 0 },
  };
}

describe("canvas history", () => {
  test("undoes and redoes the newest edit, and ignores edits that changed nothing", async () => {
    const history = new CanvasHistory();
    history.record({ scene: "Scene", itemId: 1, before: at(0), after: at(0) });
    expect(history.canUndo).toBe(false);
    history.record({ scene: "Scene", itemId: 1, before: at(0), after: at(10) });
    const placed: number[] = [];
    const place = async (_scene: string, _id: number, placement: ItemPlacement) => void placed.push(placement.position.x);
    expect(await history.step("undo", place)).toBe(true);
    expect(await history.step("undo", place)).toBe(false);
    expect(await history.step("redo", place)).toBe(true);
    expect(placed).toEqual([0, 10]);
  });

  test("steps and drags follow a renamed scene", async () => {
    const history = new CanvasHistory();
    history.record({ scene: "Old", itemId: 3, before: at(0), after: at(10) });
    history.startDrag("Old", 3, at(10));
    history.renameScene("Old", "New");
    expect(history.isDragging("New", 3)).toBe(true);
    expect(history.takeDrag("Old", 3)).toBeUndefined();
    const scenes: string[] = [];
    await history.step("undo", async (scene) => void scenes.push(scene));
    expect(scenes).toEqual(["New"]);
  });

  test("drops steps of removed items but keeps a step the engine could not carry out", async () => {
    const history = new CanvasHistory();
    history.record({ scene: "Scene", itemId: 1, before: at(0), after: at(10) });
    history.record({ scene: "Scene", itemId: 2, before: at(0), after: at(20) });
    for (const code of ["engine-timeout", "item-locked"]) {
      await expect(history.step("undo", () => Promise.reject(new Error(code)))).rejects.toThrow(code);
    }
    const placed: number[] = [];
    const undone = await history.step("undo", async (_scene, itemId) => {
      if (itemId === 2) throw new Error("item-not-found");
      placed.push(itemId);
    });
    expect(undone).toBe(true);
    expect(placed).toEqual([1]);
    expect(history.canUndo).toBe(false);
  });

  test("a history cleared while the engine is working stays empty", async () => {
    const history = new CanvasHistory();
    history.record({ scene: "Scene", itemId: 1, before: at(0), after: at(10) });
    await history.step("undo", async () => history.clear());
    expect(history.canUndo || history.canRedo).toBe(false);
  });
});
