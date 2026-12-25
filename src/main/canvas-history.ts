// Undo and redo of canvas edits (drag, resize, rotate, crop, transform), kept
// apart from the studio so its rules can be tested without the engine.

import type { ItemPlacement } from "../shared/types";

const LIMIT = 100;

interface CanvasEdit {
  scene: string;
  itemId: number;
  before: ItemPlacement;
  after: ItemPlacement;
}

/** Errors that mean a step's scene or item is gone for good. */
const REMOVED = new Set(["scene-not-found", "item-not-found"]);

function dragKey(scene: string, itemId: number): string {
  return `${scene}\u0000${itemId}`;
}

export class CanvasHistory {
  private readonly past: CanvasEdit[] = [];
  private readonly future: CanvasEdit[] = [];
  /** Placement at the start of a drag still in progress, so the whole drag is one step. */
  private readonly drags = new Map<string, ItemPlacement>();

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  isDragging(scene: string, itemId: number): boolean {
    return this.drags.has(dragKey(scene, itemId));
  }

  startDrag(scene: string, itemId: number, placement: ItemPlacement): void {
    this.drags.set(dragKey(scene, itemId), placement);
  }

  /** Ends a drag and returns where it started; undefined when none was in progress. */
  takeDrag(scene: string, itemId: number): ItemPlacement | undefined {
    const key = dragKey(scene, itemId);
    const start = this.drags.get(key);
    this.drags.delete(key);
    return start;
  }

  /** Records an edit as one undo step; an edit that changed nothing adds none. */
  record(edit: CanvasEdit): void {
    if (JSON.stringify(edit.after) === JSON.stringify(edit.before)) return;
    this.past.push(edit);
    if (this.past.length > LIMIT) this.past.shift();
    this.future.length = 0;
  }

  /** Steps belong to the scene, not to its name at the time. */
  renameScene(name: string, nextName: string): void {
    for (const edit of [...this.past, ...this.future]) if (edit.scene === name) edit.scene = nextName;
    const prefix = dragKey(name, 0).slice(0, -1);
    for (const [key, placement] of [...this.drags]) {
      if (!key.startsWith(prefix)) continue;
      this.drags.delete(key);
      this.drags.set(`${nextName}\u0000${key.slice(prefix.length)}`, placement);
    }
  }

  /** Item ids are only valid for the engine run that made them. */
  clear(): void {
    this.past.length = 0;
    this.future.length = 0;
    this.drags.clear();
  }

  /**
   * Undoes or redoes the newest edit whose item still exists, through `place`.
   * Steps of removed items and scenes are dropped. Any other failure (a locked
   * item, an engine that did not answer) keeps the step for another try.
   * False when there was nothing left to do.
   */
  async step(direction: "undo" | "redo", place: (scene: string, itemId: number, placement: ItemPlacement) => Promise<void>): Promise<boolean> {
    const from = direction === "undo" ? this.past : this.future;
    const to = direction === "undo" ? this.future : this.past;
    for (let edit = from.at(-1); edit; edit = from.at(-1)) {
      try {
        await place(edit.scene, edit.itemId, direction === "undo" ? edit.before : edit.after);
      } catch (error) {
        if (!(error instanceof Error) || !REMOVED.has(error.message)) throw error;
        if (from.at(-1) === edit) from.pop();
        continue;
      }
      // The history may have been cleared (engine restart) while the engine was working.
      if (from.at(-1) === edit) {
        from.pop();
        to.push(edit);
      }
      return true;
    }
    return false;
  }
}
