import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { sidecarFilename } from "./prepare-sidecars.mjs";

describe("prepare-sidecars", () => {
  it("formats target-triple sidecar filenames for Windows and Linux", () => {
    assert.equal(
      sidecarFilename("aria2c", "x86_64-pc-windows-msvc"),
      "aria2c-x86_64-pc-windows-msvc.exe",
    );
    assert.equal(
      sidecarFilename("yt-dlp", "x86_64-pc-windows-msvc"),
      "yt-dlp-x86_64-pc-windows-msvc.exe",
    );
    assert.equal(
      sidecarFilename("aria2c", "x86_64-unknown-linux-gnu"),
      "aria2c-x86_64-unknown-linux-gnu",
    );
  });
});
