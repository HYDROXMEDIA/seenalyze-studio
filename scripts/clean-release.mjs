// Removes every previous packaged build from release/ so each new build starts
// clean and old installers, unpacked apps, and builder logs never pile up.
//
//   node scripts/clean-release.mjs                         clear release/ completely
//   node scripts/clean-release.mjs --keep-current-version  keep release/local/<current version>
//                                                          (lets release:local resume a publish)
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const releaseDir = join(root, 'release');
// Non-build files that are deliberately stored in release/ (none in this project).
const KEEP = new Set([]);
const keepCurrentVersion = process.argv.includes('--keep-current-version');

function fail(message, error) {
  console.error(`clean-release: ${message}${error ? `: ${error.message}` : ''}`);
  process.exit(1);
}

let version;
try {
  version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
} catch (error) {
  fail('could not read the package version', error);
}

if (!existsSync(releaseDir)) {
  console.log('clean-release: no previous builds to clear.');
  process.exit(0);
}

let removed = 0;
const remove = (path) => {
  rmSync(path, { recursive: true, force: true });
  removed += 1;
};

try {
  for (const entry of readdirSync(releaseDir, { withFileTypes: true })) {
    if (KEEP.has(entry.name)) continue;
    const path = join(releaseDir, entry.name);
    if (keepCurrentVersion && entry.isDirectory() && (entry.name === version || entry.name === 'local')) {
      if (entry.name === version) continue;
      for (const child of readdirSync(path)) if (child !== version) remove(join(path, child));
      continue;
    }
    remove(path);
  }
} catch (error) {
  fail('could not clear previous builds in release/', error);
}

console.log(`clean-release: cleared ${removed} previous build item(s) from release/.`);
