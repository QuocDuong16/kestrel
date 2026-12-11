import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  CONTEXT_MENU_ITEM_ID,
  CONTEXT_MENU_PAGE_ID,
  DEFAULT_SETTINGS,
  evaluateDownloadIntercept,
  resolveContextMenuTarget,
} from "../extension/intercept-rules.js";

const CONNECTED_SETTINGS = {
  ...DEFAULT_SETTINGS,
  token: "kst_test_token",
};

describe("extension intercept-rules", () => {
  it("always intercepts .zip archives even when smaller than minSizeMb", () => {
    const decision = evaluateDownloadIntercept(
      {
        url: "https://github.com/QuocDuong16/kestrel/releases/download/v0.1.6/kestrel-extension-v0.1.6.zip",
        finalUrl: "https://release-assets.githubusercontent.com/some-signed-blob",
        filename: "kestrel-extension-v0.1.6.zip",
        fileSize: 18_432, // 18 KB (< 5 MB)
      },
      { ...CONNECTED_SETTINGS, minSizeMb: 5 },
    );

    assert.equal(decision.intercept, true);
    assert.equal(decision.reason, "known-type");
    assert.equal(decision.extension, ".zip");
    assert.equal(decision.fileSizeBytes, 18_432);
  });

  it("treats Chrome fileSize === 0 as unknown size instead of dropping the download", () => {
    const decision = evaluateDownloadIntercept(
      {
        url: "https://cdn.example.com/download?id=42",
        filename: "bundle.bin",
        fileSize: 0,
        totalBytes: 0,
      },
      { ...CONNECTED_SETTINGS, minSizeMb: 5 },
    );

    assert.equal(decision.intercept, true);
    assert.equal(decision.reason, "unknown-size");
    assert.equal(decision.fileSizeBytes, undefined);
  });

  it("skips small non-archive web assets below minSizeMb and blob URLs", () => {
    const smallPng = evaluateDownloadIntercept(
      {
        url: "https://example.com/avatar.png",
        filename: "avatar.png",
        fileSize: 40_000,
      },
      { ...CONNECTED_SETTINGS, minSizeMb: 5 },
    );
    assert.equal(smallPng.intercept, false);
    assert.equal(smallPng.reason, "below-min-size");

    const blobZip = evaluateDownloadIntercept(
      {
        url: "blob:https://drive.google.com/1234-5678",
        filename: "drive-export.zip",
        fileSize: 20_000_000,
      },
      CONNECTED_SETTINGS,
    );
    assert.equal(blobZip.intercept, false);
    assert.equal(blobZip.reason, "blob-url");
  });

  it("ignores small web page/config extensions when size is unknown", () => {
    const htmlDoc = evaluateDownloadIntercept(
      {
        url: "https://example.com/page.html",
        filename: "page.html",
        fileSize: -1,
      },
      CONNECTED_SETTINGS,
    );
    assert.equal(htmlDoc.intercept, false);
    assert.equal(htmlDoc.reason, "ignored-web-extension");
  });

  it("resolves right-click links, images, and blob video streams for Download with Kestrel", () => {
    const imgTarget = resolveContextMenuTarget(
      {
        menuItemId: CONTEXT_MENU_ITEM_ID,
        mediaType: "image",
        srcUrl: "https://cdn.example.com/assets/hero%20banner.webp",
        linkUrl: "https://example.com/post/123",
        pageUrl: "https://example.com/gallery",
      },
      null,
    );
    assert.equal(imgTarget.ok, true);
    assert.equal(imgTarget.url, "https://cdn.example.com/assets/hero%20banner.webp");
    assert.equal(imgTarget.filename, "hero banner.webp");
    assert.equal(imgTarget.referer, "https://example.com/gallery");

    // YouTube/TikTok MSE blob video falls back to pageUrl for yt-dlp
    const blobVideo = resolveContextMenuTarget(
      {
        menuItemId: CONTEXT_MENU_ITEM_ID,
        mediaType: "video",
        srcUrl: "blob:https://www.youtube.com/abcd-1234",
        pageUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      },
      null,
    );
    assert.equal(blobVideo.ok, true);
    assert.equal(blobVideo.url, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");

    const linkTarget = resolveContextMenuTarget(
      {
        menuItemId: CONTEXT_MENU_ITEM_ID,
        linkUrl: "https://dl.teamviewer.com/download/TeamViewer_Setup_x64.exe",
        pageUrl: "https://www.teamviewer.com/en/download/windows/",
      },
      null,
    );
    assert.equal(linkTarget.ok, true);
    assert.equal(linkTarget.filename, "TeamViewer_Setup_x64.exe");

    const pageVideo = resolveContextMenuTarget(
      {
        menuItemId: CONTEXT_MENU_PAGE_ID,
        pageUrl: "https://www.tiktok.com/@creator/video/123456",
      },
      null,
    );
    assert.equal(pageVideo.ok, true);
    assert.equal(pageVideo.url, "https://www.tiktok.com/@creator/video/123456");
  });
});
