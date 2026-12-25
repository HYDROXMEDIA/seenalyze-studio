// Writes THIRD_PARTY_NOTICES.txt, which ships inside the app. The npm part is read from the installed
// packages; the native part lists what is in the pinned engine archive (native-deps.json), with the
// versions read from those binaries. Run after changing a dependency or the engine:
//   node scripts/third-party-notices.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODULES = path.join(ROOT, "node_modules");
const OUTPUT = path.join(ROOT, "THIRD_PARTY_NOTICES.txt");
/** Packages whose code ends up in the shipped app; their own dependencies are included automatically. */
const BUNDLED = ["electron-updater", "mp4-muxer", "uiohook-napi", "react", "react-dom", "radix-ui", "use-intl", "zustand", "sonner", "lucide-react", "tailwind-merge", "clsx", "class-variance-authority", "tailwindcss"];

const read = (...parts) => readFileSync(path.join(...parts), "utf8");

function npmPackages() {
  const found = new Map();
  const visit = (name) => {
    // Type-only packages hold no code.
    if (found.has(name) || name.startsWith("@types/")) return;
    const manifest = JSON.parse(read(MODULES, name, "package.json"));
    found.set(name, manifest);
    for (const dependency of Object.keys(manifest.dependencies ?? {})) visit(dependency);
  };
  for (const name of BUNDLED) visit(name);
  return [...found.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function licenseText(name) {
  const file = readdirSync(path.join(MODULES, name)).find((entry) => /^(licen[cs]e|copying)/iu.test(entry));
  return file ? read(MODULES, name, file).trim() : "(The package ships no license file; see the license named above.)";
}

export function thirdPartyNotices() {
  const engine = JSON.parse(read(ROOT, "native-deps.json")).dependencies.find((entry) => entry.name === "obs-studio-node");
  const electron = JSON.parse(read(MODULES, "electron", "package.json")).version;
  const syphon = path.join(ROOT, "vendor", "obs-studio-node", "PlugIns", "mac-syphon.plugin", "Contents", "Resources", "syphon_license.txt");
  const sections = [
    `SEENALYZE STUDIO is free software, licensed under the GNU General Public License, version 2 or later
(see the LICENSE file beside this one). Its source code is at
https://github.com/HYDROXMEDIA/seenalyze-studio

The app is distributed with the third-party software listed below. The FFmpeg build included with the
streaming engine is configured with --enable-gpl --enable-version3 and states that it is licensed under
the GNU General Public License, version 3 or later: https://www.gnu.org/licenses/gpl-3.0.html`,
    `STREAMING ENGINE

obs-studio-node ${engine.version} (GPL-2.0), prebuilt by Streamlabs
  Archive: ${engine.url}${engine.archive.replace("[VERSION]", engine.version)}
  Source: https://github.com/streamlabs/obs-studio-node

Contained in that archive (versions as the macOS arm64 binaries report them):
  libobs 32.1.1sl12            https://github.com/streamlabs/obs-studio
  FFmpeg n7.1.5 (GPL-3.0+)     https://ffmpeg.org
  x264 (GPL, linked by FFmpeg) https://www.videolan.org/developers/x264.html
  Chromium Embedded Framework  https://bitbucket.org/chromiumembedded/cef
  Syphon framework             https://github.com/Syphon/Syphon-Framework
  libcurl 7.88.1               https://curl.se
  Mbed TLS 3.6.4               https://github.com/Mbed-TLS/mbedtls
  SRT 1.5.2                    https://github.com/Haivision/srt
  librist                      https://code.videolan.org/rist/librist
  libdatachannel               https://github.com/paullouisageneau/libdatachannel
  FreeType                     https://freetype.org
The FFmpeg build also enables libaom, libopus, libvorbis, libvpx, libtheora and libmp3lame.
Each project's license terms are published at the address beside it.`,
    existsSync(syphon) ? `SYPHON\n\n${readFileSync(syphon, "utf8").trim()}` : null,
    `ELECTRON ${electron} (MIT)

${read(MODULES, "electron", "LICENSE").trim()}

Electron contains Chromium and Node.js; their notices are published with each Electron release:
https://github.com/electron/electron/releases/tag/v${electron}`,
    `libuiohook (LGPL-3.0-or-later), inside uiohook-napi
Copyright (C) 2006-2023 Alexander Barker. https://github.com/kwhat/libuiohook/
License: https://www.gnu.org/licenses/lgpl-3.0.html`,
    `OPTIONAL DOWNLOADS (not part of the installer)
Screen-recording captions download, on first use and only when you ask for them, WhisperKit
(https://github.com/argmaxinc/WhisperKit) on macOS or whisper.cpp (https://github.com/ggml-org/whisper.cpp)
and its model on Windows.`,
    ...npmPackages().map(([name, manifest]) => `${name} ${manifest.version} (${manifest.license})\n\n${licenseText(name)}`),
  ];
  return `${sections.filter(Boolean).join(`\n\n${"-".repeat(80)}\n\n`)}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(OUTPUT, thirdPartyNotices());
  console.log("third-party-notices: wrote THIRD_PARTY_NOTICES.txt");
}
