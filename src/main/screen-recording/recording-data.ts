import { app } from 'electron';
import { createHash } from 'node:crypto';
import { mkdirSync, promises as fs } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Data kept for each screen recording (pointer path, editor changes) lives in
// the app's own folder, never next to the video, so the user's folders only hold
// the videos themselves. Each recording gets a folder named after its path.

const SOURCE_FILE = 'source.json';
const INTERACTIONS_FILE = 'interactions.json';
const PROJECT_FILE = 'edits.json';

function rootDirectory(): string {
  return join(app.getPath('userData'), 'recording-data');
}

function normalize(videoPath: string): string {
  const absolute = resolve(videoPath);
  // macOS and Windows treat file names case-insensitively by default.
  return process.platform === 'linux' ? absolute : absolute.toLowerCase();
}

export function recordingDataDirectory(videoPath: string): string {
  return join(rootDirectory(), createHash('sha256').update(normalize(videoPath)).digest('hex').slice(0, 32));
}

export function interactionLogPath(videoPath: string): string {
  return join(recordingDataDirectory(videoPath), INTERACTIONS_FILE);
}

export function editorProjectPath(videoPath: string): string {
  return join(recordingDataDirectory(videoPath), PROJECT_FILE);
}

// Creates the recording's folder and remembers which video it belongs to.
export async function prepareRecordingData(videoPath: string): Promise<void> {
  const directory = recordingDataDirectory(videoPath);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(join(directory, SOURCE_FILE), JSON.stringify({ video: resolve(videoPath) }));
}

export function ensureRecordingDataSync(videoPath: string): void {
  mkdirSync(recordingDataDirectory(videoPath), { recursive: true });
}

export async function removeRecordingData(videoPath: string): Promise<void> {
  await fs.rm(recordingDataDirectory(videoPath), { recursive: true, force: true });
}

// Every saved edit, for finding which background images are still used.
export async function editorProjectPaths(): Promise<string[]> {
  const names = await recordingDataNames();
  return names.map((name) => join(rootDirectory(), name, PROJECT_FILE));
}

// Folders of saved recording data. Only a missing root means "none": any other read error is thrown, because
// callers decide what to delete from this list and an empty one would make everything look unused.
async function recordingDataNames(): Promise<string[]> {
  try {
    return await fs.readdir(rootDirectory());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/** True only when nothing is at the path; a permission or drive error says nothing about whether it was deleted. */
export async function isGone(path: string): Promise<boolean> {
  try {
    await fs.stat(path);
    return false;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return true;
    console.warn(`[screen-recording] A file could not be checked and is treated as present: ${code ?? 'unknown error'}`);
    return false;
  }
}

// Removes the data of recordings whose video no longer exists. Returns how many were removed.
export async function pruneRecordingData(): Promise<number> {
  const names = await recordingDataNames();
  let removed = 0;
  for (const name of names) {
    const directory = join(rootDirectory(), name);
    let video: unknown;
    try {
      video = (JSON.parse(await fs.readFile(join(directory, SOURCE_FILE), 'utf8')) as { video?: unknown }).video;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // A folder without the file has nothing to say which video it belongs to; it is left alone.
      if (code !== 'ENOENT') console.warn(`[screen-recording] Recording data could not be read: ${code ?? (error as Error).message}`);
      video = null;
    }
    if (typeof video !== 'string') continue;
    // Only a video gone from a folder that is still there counts as deleted;
    // a disconnected drive keeps its recordings' data.
    const [videoGone, folderGone] = await Promise.all([isGone(video), isGone(dirname(video))]);
    if (videoGone && !folderGone) {
      await fs.rm(directory, { recursive: true, force: true }).then(
        () => { removed += 1; },
        (error: unknown) => console.warn(`[screen-recording] Old recording data could not be removed: ${error instanceof Error ? error.message : String(error)}`)
      );
    }
  }
  return removed;
}
