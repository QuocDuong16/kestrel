import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  bumpVersions,
  checkVersionsSynced,
  normalizeSemver,
  updateCargoTomlVersion,
} from "./bump-version.mjs";

function createFixtureRepo(initialVersion = "0.1.0") {
  const root = mkdtempSync(join(tmpdir(), "kestrel-bump-test-"));
  mkdirSync(join(root, "src-tauri"), { recursive: true });
  mkdirSync(join(root, "extension"), { recursive: true });

  writeFileSync(
    join(root, "Cargo.toml"),
    [
      "[workspace]",
      'members = ["src-tauri"]',
      "",
      "[workspace.package]",
      `version = "${initialVersion}"`,
      'edition = "2024"',
      "",
      "[workspace.dependencies]",
      'serde = { version = "=1.0.230" }',
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(root, "package.json"),
    `${JSON.stringify({ name: "kestrel", version: initialVersion }, null, 2)}\n`,
    "utf8",
  );
  writeFileSync(
    join(root, "src-tauri", "tauri.conf.json"),
    `${JSON.stringify({ productName: "Kestrel", version: initialVersion }, null, 2)}\n`,
    "utf8",
  );
  writeFileSync(
    join(root, "extension", "manifest.json"),
    `${JSON.stringify({ manifest_version: 3, version: initialVersion }, null, 2)}\n`,
    "utf8",
  );
  return root;
}

describe("bump-version", () => {
  it("normalizes valid SemVer strings and rejects invalid versions", () => {
    assert.equal(normalizeSemver("0.2.0"), "0.2.0");
    assert.equal(normalizeSemver("v1.4.3"), "1.4.3");
    assert.equal(normalizeSemver("v2.0.0-rc.1"), "2.0.0-rc.1");

    assert.throws(() => normalizeSemver("0.2"));
    assert.throws(() => normalizeSemver("abc"));
    assert.throws(() => normalizeSemver("v01.2.3"));
  });

  it("updates only [workspace.package].version in Cargo.toml", () => {
    const input = [
      "[workspace.package]",
      'version = "0.1.0"',
      "[workspace.dependencies]",
      'serde = { version = "=1.0.230" }',
    ].join("\n");
    const output = updateCargoTomlVersion(input, "0.3.0");
    assert.match(output, /\[workspace\.package\]\nversion = "0\.3\.0"/);
    assert.match(output, /serde = \{ version = "=1\.0\.230" \}/);
  });

  it("bumps all 4 manifests and detects version drift with checkVersionsSynced", () => {
    const root = createFixtureRepo("0.1.0");
    try {
      assert.equal(checkVersionsSynced(root), "0.1.0");

      bumpVersions("v0.2.5", root);
      assert.equal(checkVersionsSynced(root), "0.2.5");

      const manifest = JSON.parse(
        readFileSync(join(root, "extension", "manifest.json"), "utf8"),
      );
      assert.equal(manifest.version, "0.2.5");

      // Introduce drift and verify check fails.
      writeFileSync(
        join(root, "package.json"),
        `${JSON.stringify({ name: "kestrel", version: "0.9.9" }, null, 2)}\n`,
        "utf8",
      );
      assert.throws(() => checkVersionsSynced(root), /out of sync/i);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
