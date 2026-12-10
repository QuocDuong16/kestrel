import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildRows,
  formatTable,
  loadWorkspaceRustVersion,
  sparseIndexPath,
} from "./run_cargo_outdated.mjs";

describe("run_cargo_outdated", () => {
  it("computes crates.io sparse index paths correctly", () => {
    assert.equal(sparseIndexPath("a"), "1/a");
    assert.equal(sparseIndexPath("ab"), "2/ab");
    assert.equal(sparseIndexPath("syn"), "3/s/syn");
    assert.equal(sparseIndexPath("Serde"), "se/rd/serde");
  });

  it("ignores yanked and prerelease versions for stable pins", () => {
    const rows = buildRows(
      [
        {
          name: "tauri",
          requirements: new Set(["=2.13.0"]),
          members: new Set(["kestrel"]),
        },
      ],
      new Map([
        [
          "tauri",
          [
            { vers: "2.13.0", yanked: false },
            { vers: "2.14.0", yanked: true },
            { vers: "3.0.0-alpha.6", yanked: false },
            { vers: "2.13.1", yanked: false, rust_version: "1.92" },
          ],
        ],
      ]),
      { rustVersion: "1.100.1" },
    );

    assert.equal(rows.length, 1);
    assert.equal(rows[0].latest, "2.13.1");
    assert.equal(rows[0].update, "patch");
    assert.match(formatTable(rows), /tauri/);
  });

  it("reads the pinned workspace rust-version from Cargo.toml", () => {
    assert.equal(loadWorkspaceRustVersion(), "1.100.1");
  });
});
