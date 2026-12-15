import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const BINARIES_DIR = resolve(REPO_ROOT, "src-tauri", "binaries");

const STUB_MARKER = "KESTREL_SIDECAR_STUB";

export const SIDECAR_SOURCES = {
  "x86_64-pc-windows-msvc": {
    ytDlpUrl:
      "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
    ext: ".exe",
  },
  "x86_64-unknown-linux-gnu": {
    ytDlpUrl:
      "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux",
    ext: "",
  },
};

export function sidecarFilename(name, targetTriple) {
  const ext = targetTriple.includes("windows") ? ".exe" : "";
  return `${name}-${targetTriple}${ext}`;
}

export function isStubFile(filePath) {
  if (!existsSync(filePath)) return false;
  const stats = statSync(filePath);
  if (stats.size > 1024) return false;
  try {
    return readFileSync(filePath, "utf8").includes(STUB_MARKER);
  } catch {
    return false;
  }
}

function findHostBinary(name) {
  const cmd = process.platform === "win32" ? "where" : "which";
  const result = spawnSync(cmd, [name], { encoding: "utf8" });
  if (result.status !== 0) return null;
  const first = result.stdout.trim().split(/\r?\n/)[0]?.trim();
  return first && existsSync(first) ? first : null;
}

function writeStub(filePath, name, targetTriple) {
  mkdirSync(dirname(filePath), { recursive: true });
  const isWindows = targetTriple.includes("windows");
  const content = isWindows
    ? `@echo off\r\nrem ${STUB_MARKER}\r\necho ${name} sidecar placeholder; run "make sidecars-fetch" to install real binaries.\r\nexit /b 1\r\n`
    : `#!/usr/bin/env sh\n# ${STUB_MARKER}\necho "${name} sidecar placeholder; run 'make sidecars-fetch' or install ${name} on PATH." >&2\nexit 1\n`;
  writeFileSync(filePath, content, "utf8");
  if (!isWindows) {
    chmodSync(filePath, 0o755);
  }
}

export function ensureStubs(targets = ["x86_64-unknown-linux-gnu", "x86_64-pc-windows-msvc"]) {
  mkdirSync(BINARIES_DIR, { recursive: true });
  for (const target of targets) {
    const dest = resolve(BINARIES_DIR, sidecarFilename("yt-dlp", target));
    if (existsSync(dest) && !isStubFile(dest)) {
      continue;
    }
    if (target === "x86_64-unknown-linux-gnu" && process.platform === "linux") {
      const hostBin = findHostBinary("yt-dlp");
      if (hostBin) {
        copyFileSync(hostBin, dest);
        chmodSync(dest, 0o755);
        console.log(`Copied host yt-dlp -> ${dest}`);
        continue;
      }
    }
    if (!existsSync(dest)) {
      writeStub(dest, "yt-dlp", target);
    }
  }
}

async function downloadFile(url, dest) {
  const response = await fetch(url, {
    headers: { "user-agent": "kestrel-sidecar-fetcher" },
    redirect: "follow",
  });
  if (!response.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, bytes);
}

async function fetchWindowsSidecars(target) {
  const cfg = SIDECAR_SOURCES[target];
  const ytDlpDest = resolve(BINARIES_DIR, sidecarFilename("yt-dlp", target));

  if (!existsSync(ytDlpDest) || isStubFile(ytDlpDest)) {
    console.log(`Downloading yt-dlp from ${cfg.ytDlpUrl}...`);
    await downloadFile(cfg.ytDlpUrl, ytDlpDest);
    console.log(`Installed ${ytDlpDest}`);
  }
}

async function fetchLinuxSidecars(target) {
  const cfg = SIDECAR_SOURCES[target];
  const ytDlpDest = resolve(BINARIES_DIR, sidecarFilename("yt-dlp", target));

  if (!existsSync(ytDlpDest) || isStubFile(ytDlpDest)) {
    console.log(`Downloading yt-dlp from ${cfg.ytDlpUrl}...`);
    await downloadFile(cfg.ytDlpUrl, ytDlpDest);
    chmodSync(ytDlpDest, 0o755);
    console.log(`Installed ${ytDlpDest}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const download = args.includes("--download");
  const targetIdx = args.indexOf("--target");
  const target =
    targetIdx >= 0 && args[targetIdx + 1]
      ? args[targetIdx + 1]
      : process.platform === "win32"
        ? "x86_64-pc-windows-msvc"
        : "x86_64-unknown-linux-gnu";

  if (!download) {
    ensureStubs();
    return;
  }

  mkdirSync(BINARIES_DIR, { recursive: true });
  if (target === "x86_64-pc-windows-msvc") {
    await fetchWindowsSidecars(target);
  } else if (target === "x86_64-unknown-linux-gnu") {
    await fetchLinuxSidecars(target);
  } else {
    throw new Error(`Unsupported sidecar target: ${target}`);
  }
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  await main();
}
