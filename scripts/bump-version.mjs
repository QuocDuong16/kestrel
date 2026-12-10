import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REPO_ROOT = resolve(import.meta.dirname, "..");

const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

/**
 * Validates and normalizes a SemVer string (accepts `0.2.0` or `v0.2.0`).
 * Returns the bare SemVer string (`0.2.0`) or throws an Error on invalid input.
 */
export function normalizeSemver(raw) {
  if (typeof raw !== "string") {
    throw new Error("Version must be a string (e.g. 0.2.0 or v0.2.0).");
  }
  const trimmed = raw.trim().replace(/^v/i, "");
  if (!SEMVER_PATTERN.test(trimmed)) {
    throw new Error(
      `Invalid SemVer version '${raw}'. Expected format like 0.2.0 or v0.2.0.`,
    );
  }
  return trimmed;
}

/**
 * Updates `version = "..."` strictly inside `[workspace.package]` of Cargo.toml.
 */
export function updateCargoTomlVersion(content, nextVersion) {
  const lines = content.split("\n");
  let inWorkspacePackage = false;
  let updated = false;

  const nextLines = lines.map((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) {
      inWorkspacePackage = trimmed === "[workspace.package]";
      return line;
    }
    if (inWorkspacePackage && !updated && /^version\s*=\s*"[^"]*"/.test(trimmed)) {
      updated = true;
      return line.replace(/version\s*=\s*"[^"]*"/, `version = "${nextVersion}"`);
    }
    return line;
  });

  if (!updated) {
    throw new Error("Could not find version field inside [workspace.package] in Cargo.toml.");
  }
  return nextLines.join("\n");
}

export function readCargoTomlVersion(content) {
  const lines = content.split("\n");
  let inWorkspacePackage = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) {
      inWorkspacePackage = trimmed === "[workspace.package]";
      continue;
    }
    if (inWorkspacePackage) {
      const match = /^version\s*=\s*"([^"]*)"/.exec(trimmed);
      if (match) {
        return match[1];
      }
    }
  }
  throw new Error("Missing [workspace.package].version in Cargo.toml.");
}

function updateJsonVersion(filePath, nextVersion) {
  const raw = readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw);
  parsed.version = nextVersion;
  writeFileSync(filePath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
}

function readJsonVersion(filePath) {
  const parsed = JSON.parse(readFileSync(filePath, "utf8"));
  if (typeof parsed.version !== "string" || !parsed.version.trim()) {
    throw new Error(`Missing string "version" field in ${filePath}.`);
  }
  return parsed.version;
}

export function versionTargetPaths(root = REPO_ROOT) {
  return {
    cargoToml: resolve(root, "Cargo.toml"),
    packageJson: resolve(root, "package.json"),
    tauriConf: resolve(root, "src-tauri", "tauri.conf.json"),
    extensionManifest: resolve(root, "extension", "manifest.json"),
  };
}

/**
 * Updates all 4 authoritative version files synchronously.
 */
export function bumpVersions(rawVersion, root = REPO_ROOT) {
  const version = normalizeSemver(rawVersion);
  const paths = versionTargetPaths(root);

  const cargoRaw = readFileSync(paths.cargoToml, "utf8");
  const updatedCargo = updateCargoTomlVersion(cargoRaw, version);
  writeFileSync(paths.cargoToml, updatedCargo, "utf8");

  updateJsonVersion(paths.packageJson, version);
  updateJsonVersion(paths.tauriConf, version);
  updateJsonVersion(paths.extensionManifest, version);

  return { version, paths };
}

/**
 * Verifies that all 4 files share the exact same valid SemVer version.
 */
export function checkVersionsSynced(root = REPO_ROOT) {
  const paths = versionTargetPaths(root);
  const entries = [
    ["Cargo.toml", readCargoTomlVersion(readFileSync(paths.cargoToml, "utf8"))],
    ["package.json", readJsonVersion(paths.packageJson)],
    ["src-tauri/tauri.conf.json", readJsonVersion(paths.tauriConf)],
    ["extension/manifest.json", readJsonVersion(paths.extensionManifest)],
  ];

  const expected = normalizeSemver(entries[0][1]);
  const mismatches = entries.filter(([, ver]) => ver !== expected);
  if (mismatches.length > 0) {
    const details = entries.map(([file, ver]) => `  - ${file}: ${ver}`).join("\n");
    throw new Error(`Project versions are out of sync:\n${details}`);
  }
  return expected;
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes("--check")) {
    const version = checkVersionsSynced();
    console.log(`All 4 project manifests are synchronized at v${version}.`);
    return;
  }

  const targetVersion = args[0];
  if (!targetVersion) {
    console.error("Usage: node scripts/bump-version.mjs <x.y.z | vx.y.z | --check>");
    process.exit(1);
  }

  const { version } = bumpVersions(targetVersion);
  console.log(`Bumped Kestrel version to ${version} across:`);
  console.log("  - Cargo.toml");
  console.log("  - package.json");
  console.log("  - src-tauri/tauri.conf.json");
  console.log("  - extension/manifest.json");
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main();
}
