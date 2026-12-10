import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { extractChangelogSection, resolveReleaseNotes } from "./extract-release-notes.mjs";

const SAMPLE_CHANGELOG = `# Changelog

## [0.2.0] - 2026-12-15

### Added
- Click-through Dynamic Island border.
- Windows SMTC media controls.

### Fixed
- Prevents animation clipping on collapse.

## [0.1.0] - 2026-12-10

### Added
- Initial release.
`;

describe("extract-release-notes", () => {
  it("extracts the exact version section with or without leading v", () => {
    const body = extractChangelogSection(SAMPLE_CHANGELOG, "v0.2.0");
    assert.ok(body);
    assert.match(body, /Click-through Dynamic Island border/);
    assert.match(body, /Prevents animation clipping/);
    assert.doesNotMatch(body, /Initial release/);
  });

  it("returns null when the requested version is missing", () => {
    assert.equal(extractChangelogSection(SAMPLE_CHANGELOG, "v9.9.9"), null);
  });

  it("extracts the current 0.1.0 release notes from the repository CHANGELOG.md", () => {
    const notes = resolveReleaseNotes("v0.1.0");
    assert.match(notes, /Dynamic Island/);
    assert.match(notes, /Deep Uninstaller/);
  });
});
