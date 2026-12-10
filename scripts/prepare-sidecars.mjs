import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const BINARIES_DIR = resolve(REPO_ROOT, "src-tauri", "binaries");

const STUB_MARKER = "KESTREL_SIDECAR_STUB";

export const SIDECAR_SOURCES = {
  "x86_64-pc-windows-msvc": {
    aria2ZipUrl:
      "https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip",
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
    for (const name of ["aria2c", "yt-dlp"]) {
      const dest = resolve(BINARIES_DIR, sidecarFilename(name, target));
      if (existsSync(dest) && !isStubFile(dest)) {
        continue;
      }
      if (target === "x86_64-unknown-linux-gnu" && process.platform === "linux") {
        const hostBin = findHostBinary(name);
        if (hostBin) {
          copyFileSync(hostBin, dest);
          chmodSync(dest, 0o755);
          console.log(`Copied host ${name} -> ${dest}`);
          continue;
        }
      }
      if (!existsSync(dest)) {
        writeStub(dest, name, target);
      }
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
  const aria2Dest = resolve(BINARIES_DIR, sidecarFilename("aria2c", target));
  const ytDlpDest = resolve(BINARIES_DIR, sidecarFilename("yt-dlp", target));

  if (!existsSync(aria2Dest) || isStubFile(aria2Dest)) {
    const zipPath = resolve(BINARIES_DIR, "aria2-win64.zip");
    const extractDir = resolve(BINARIES_DIR, ".aria2-extract");
    console.log(`Downloading aria2c from ${cfg.aria2ZipUrl}...`);
    await downloadFile(cfg.aria2ZipUrl, zipPath);

    if (process.platform === "win32") {
      const ps = spawnSync(
        "pwsh",
        [
          "-NoProfile",
          "-Command",
          `Expand-Archive -Path '${zipPath}' -DestinationPath '${extractDir}' -Force; $exe = Get-ChildItem -Path '${extractDir}' -Filter 'aria2c.exe' -Recurse | Select-Object -First 1; Copy-Item -Path $exe.FullName -Destination '${aria2Dest}' -Force; Remove-Item -Recurse -Force '${extractDir}','${zipPath}'`,
        ],
        { stdio: "inherit" },
      );
      if (ps.status !== 0) {
        throw new Error("Failed to extract aria2c.exe via PowerShell");
      }
    } else {
      const py = spawnSync(
        "python3",
        [
          "-c",
          `import zipfile, shutil, os; z=zipfile.ZipFile(${JSON.stringify(zipPath)}); m=[n for n in z.namelist() if n.endswith('aria2c.exe')][0]; z.extract(m, ${JSON.stringify(extractDir)}); shutil.copyfile(os.path.join(${JSON.stringify(extractDir)}, m), ${JSON.stringify(aria2Dest)}); shutil.rmtree(${JSON.stringify(extractDir)}); os.remove(${JSON.stringify(zipPath)})`,
        ],
        { stdio: "inherit" },
      );
      if (py.status !== 0) {
        throw new Error("Failed to extract aria2c.exe via python3");
      }
    }
    console.log(`Installed ${aria2Dest}`);
  }

  if (!existsSync(ytDlpDest) || isStubFile(ytDlpDest)) {
    console.log(`Downloading yt-dlp from ${cfg.ytDlpUrl}...`);
    await downloadFile(cfg.ytDlpUrl, ytDlpDest);
    console.log(`Installed ${ytDlpDest}`);
  }
}

async function fetchLinuxSidecars(target) {
  const cfg = SIDECAR_SOURCES[target];
  const aria2Dest = resolve(BINARIES_DIR, sidecarFilename("aria2c", target));
  const ytDlpDest = resolve(BINARIES_DIR, sidecarFilename("yt-dlp", target));

  if (!existsSync(aria2Dest) || isStubFile(aria2Dest)) {
    const hostAria2 = findHostBinary("aria2c");
    if (hostAria2) {
      copyFileSync(hostAria2, aria2Dest);
      chmodSync(aria2Dest, 0o755);
      console.log(`Copied host aria2c -> ${aria2Dest}`);
    } else {
      console.warn("aria2c not found on host PATH (install via `sudo apt install aria2`); keeping stub.");
      writeStub(aria2Dest, "aria2c", target);
    }
  }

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
