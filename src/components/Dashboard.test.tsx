import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Dashboard } from "./Dashboard";
import * as tauriBridge from "../lib/tauri";

describe("Dashboard", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.removeItem("kestrel:theme");
    delete document.documentElement.dataset.theme;
  });

  it("opens on the requested tab and switches between Downloads and Uninstaller", async () => {
    render(<Dashboard initialTab="downloads" />);

    expect(
      await screen.findByRole("heading", { name: "Downloads" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Uninstaller" }));

    expect(
      screen.getByRole("heading", { name: "Deep Uninstaller" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Windows core paths protected/i)).toBeInTheDocument();
  });

  it("submits manual download URL and renders active transfer controls", async () => {
    const addSpy = vi.spyOn(tauriBridge, "addDownload").mockResolvedValue(null);
    const pauseSpy = vi
      .spyOn(tauriBridge, "pauseDownload")
      .mockResolvedValue();

    vi.spyOn(tauriBridge, "getDownloadsSnapshot").mockResolvedValue({
      items: [
        {
          id: "gid-9",
          gid: "gid-9",
          engine: "aria2",
          url: "https://example.com/archive.zip",
          filename: "archive.zip",
          saveDir: "/downloads",
          filePath: "/downloads/archive.zip",
          totalBytes: 50 * 1024 * 1024,
          completedBytes: 25 * 1024 * 1024,
          speedBytesPerSec: 8 * 1024 * 1024,
          progress: 50,
          etaSeconds: 3,
          connections: 16,
          status: "active",
          errorMessage: null,
          createdAtMs: 1,
        },
      ],
      activeCount: 1,
      totalSpeedBytesPerSec: 8 * 1024 * 1024,
      overallProgress: 50,
      primaryItem: null,
      aria2Ready: true,
      aria2Error: null,
    });

    render(<Dashboard initialTab="downloads" />);

    expect(await screen.findByText("archive.zip")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pause archive.zip" }));
    expect(pauseSpy).toHaveBeenCalledWith("gid-9");

    const urlInput = screen.getByLabelText("Download URL");
    fireEvent.change(urlInput, {
      target: { value: "https://example.com/setup.exe" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Download" }));

    await waitFor(() => {
      expect(addSpy).toHaveBeenCalledWith({
        url: "https://example.com/setup.exe",
        filename: undefined,
      });
    });
  });

  it("regenerates the persistent bridge token when clicking Regenerate", async () => {    const regenSpy = vi
      .spyOn(tauriBridge, "regenerateBridgeToken")
      .mockResolvedValue({
        bridgeUrl: "http://127.0.0.1:47921",
        wsUrl: "ws://127.0.0.1:47921/ws",
        token: "kst_rotated_token",
        port: 47921,
        aria2Ready: true,
        defaultDownloadDir: "/downloads",
      });

    render(<Dashboard initialTab="downloads" />);

    fireEvent.click(await screen.findByTestId("downloads-extension-toggle"));
    const regenBtn = await screen.findByRole("button", { name: /regenerate/i });
    await waitFor(() => {
      expect(regenBtn).toBeEnabled();
    });
    fireEvent.click(regenBtn);
    // Regenerating revokes the old token, so it requires an explicit confirmation.
    fireEvent.click(await screen.findByTestId("downloads-regenerate-confirm"));

    await waitFor(() => {
      expect(regenSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("opens the Chrome Extension download archive when clicking Get Extension (.zip)", async () => {
    const extSpy = vi
      .spyOn(tauriBridge, "openChromeExtensionDownload")
      .mockResolvedValue(
        "https://github.com/QuocDuong16/kestrel/releases/download/v0.1.0/kestrel-extension-v0.1.0.zip",
      );

    render(<Dashboard initialTab="downloads" />);

    fireEvent.click(await screen.findByTestId("downloads-extension-toggle"));
    const extBtn = await screen.findByRole("button", {
      name: /Get Extension \(\.zip\)/i,
    });
    fireEvent.click(extBtn);

    await waitFor(() => {
      expect(extSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("downloads FFmpeg on demand when clicking Install FFmpeg", async () => {
    const installSpy = vi.spyOn(tauriBridge, "installFfmpeg").mockResolvedValue({
      installed: true,
      path: "C:\\Users\\dev\\AppData\\Local\\kestrel\\bin\\ffmpeg.exe",
      dir: "C:\\Users\\dev\\AppData\\Local\\kestrel\\bin",
      source: "managed",
      state: "ready",
      progress: 100,
      message: "FFmpeg installed — 1080p/4K merging enabled.",
    });

    render(<Dashboard initialTab="downloads" />);

    const btn = await screen.findByRole("button", {
      name: /Install FFmpeg/i,
    });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(installSpy).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByTitle(/ffmpeg\.exe/i)).toBeInTheDocument();
  });

  it("checks for updates, shows release notes banner, and triggers Update & Restart", async () => {
    vi.spyOn(tauriBridge, "checkForUpdates").mockResolvedValue({
      available: true,
      configured: true,
      currentVersion: "0.1.0",
      latestVersion: "0.2.0",
      body: "Adds click-through Island and Windows SMTC.",
      date: "2026-12-10",
      message: "Kestrel v0.2.0 is ready to install.",
    });
    const installUpdateSpy = vi
      .spyOn(tauriBridge, "installUpdate")
      .mockResolvedValue();

    render(<Dashboard initialTab="downloads" />);

    fireEvent.click(
      await screen.findByRole("button", { name: /Check for Updates/i }),
    );

    expect(await screen.findByTestId("update-banner")).toHaveTextContent(
      /Update Available: Kestrel v0\.2\.0/i,
    );
    expect(screen.getByTestId("update-available-dot")).toBeInTheDocument();
    expect(
      screen.getByText(/Adds click-through Island and Windows SMTC/i),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Update & Restart/i }),
    );

    await waitFor(() => {
      expect(installUpdateSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("displays the post-update What's New banner with formatted release notes and dismisses cleanly", async () => {
    vi.spyOn(tauriBridge, "getWhatsNewNotice").mockResolvedValue({
      version: "0.2.0",
      date: "2026-12-15",
      body: "### Added\n- **Click-through** border for Dynamic Island.\n- `Alt+K` global shortcut.",
    });
    const dismissSpy = vi
      .spyOn(tauriBridge, "dismissWhatsNewNotice")
      .mockResolvedValue();

    render(<Dashboard initialTab="downloads" />);

    const banner = await screen.findByTestId("whats-new-banner");
    expect(banner).toHaveTextContent(/Updated to Kestrel v0\.2\.0/i);
    expect(banner).toHaveTextContent(/Click-through/i);
    expect(banner).toHaveTextContent(/Alt\+K/i);

    fireEvent.click(
      screen.getByRole("button", { name: /Dismiss What's New notice/i }),
    );

    await waitFor(() => {
      expect(dismissSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId("whats-new-banner")).not.toBeInTheDocument();
  });

  it("renders custom frameless titlebar controls and switches to Settings view", async () => {
    const minSpy = vi
      .spyOn(tauriBridge, "minimizeCurrentWindow")
      .mockResolvedValue();
    const closeSpy = vi
      .spyOn(tauriBridge, "closeCurrentWindow")
      .mockResolvedValue();

    render(<Dashboard initialTab="downloads" />);

    expect(
      await screen.findByText(/Bridge listening at/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Minimize window" }));
    fireEvent.click(screen.getByRole("button", { name: "Close window" }));
    expect(minSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(
      screen.getByRole("heading", { name: "Settings" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Launch at startup")).toBeInTheDocument();
  });

  it("hides long error text behind a clickable details modal with Copy and Retry", async () => {
    const addSpy = vi.spyOn(tauriBridge, "addDownload").mockResolvedValue(null);
    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextSpy },
      configurable: true,
    });

    const longError =
      "Network problem has occurred. cause:A socket operation was attempted to an unreachable network.";
    vi.spyOn(tauriBridge, "getDownloadsSnapshot").mockResolvedValue({
      items: [
        {
          id: "gid-err",
          gid: "gid-err",
          engine: "aria2",
          url: "https://www.facebook.com/video-download",
          filename: "www.facebook.com-download",
          saveDir: "C:/Users/niand/Downloads",
          filePath: "C:/Users/niand/Downloads/www.facebook.com-download",
          totalBytes: 0,
          completedBytes: 0,
          speedBytesPerSec: 0,
          progress: 0,
          etaSeconds: null,
          connections: 16,
          status: "error",
          errorMessage: longError,
          createdAtMs: 1,
        },
      ],
      activeCount: 0,
      totalSpeedBytesPerSec: 0,
      overallProgress: 0,
      primaryItem: null,
      aria2Ready: true,
      aria2Error: null,
    });

    render(<Dashboard initialTab="downloads" />);

    expect(
      await screen.findByText("www.facebook.com-download"),
    ).toBeInTheDocument();
    expect(screen.queryByText(longError)).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: /View error details for www\.facebook\.com-download/i,
      }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(longError);

    fireEvent.click(screen.getByRole("button", { name: /Copy Error/i }));
    await waitFor(() => {
      expect(writeTextSpy).toHaveBeenCalledWith(
        expect.stringContaining(longError),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /Retry Download/i }));
    await waitFor(() => {
      expect(addSpy).toHaveBeenCalledWith({
        url: "https://www.facebook.com/video-download",
        filename: "www.facebook.com-download",
      });
    });
  });

  it("opens prefilled DownloadOptionsModal from Dynamic Island, resolves video URL, and submits chosen quality preset", async () => {
    vi.spyOn(tauriBridge, "takePendingDownloadPrefill").mockResolvedValue({
      url: null,
      title: "Tôi đã nấu bít tết bằng tia sét",
      artist: "Mark Rober",
      sourceApp: "Chrome",
      thumbnailDataUrl: null,
      cookies: null,
      referer: null,
      userAgent: null,
      urlSource: null,
    });
    const resolveSpy = vi
      .spyOn(tauriBridge, "resolveMediaUrl")
      .mockResolvedValue("https://www.youtube.com/watch?v=markrober123");
    const addSpy = vi.spyOn(tauriBridge, "addDownload").mockResolvedValue(null);

    render(<Dashboard initialTab="downloads" />);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Tôi đã nấu bít tết bằng tia sét");

    await waitFor(() => {
      expect(resolveSpy).toHaveBeenCalledWith(
        "Tôi đã nấu bít tết bằng tia sét",
        "Mark Rober",
      );
    });

    const urlInput = screen.getByLabelText("Media URL");
    await waitFor(() => {
      expect(urlInput).toHaveValue(
        "https://www.youtube.com/watch?v=markrober123",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /Audio Only/i }));
    fireEvent.click(screen.getByRole("button", { name: /Start Download/i }));

    await waitFor(() => {
      expect(addSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          url: "https://www.youtube.com/watch?v=markrober123",
          qualityPreset: "audio",
        }),
      );
    });
  });

  it("toggles between Twilight Light and Midnight Dark from TitleBar and Settings", async () => {
    const themeSpy = vi
      .spyOn(tauriBridge, "setAppTheme")
      .mockResolvedValue({
        autoHideWhenIdle: false,
        defaultDownloadDir: null,
        globalShortcut: "Alt+K",
        theme: "dark",
        smartBoostEnabled: false,
        smartBoostThresholdPercent: 85,
      });

    render(<Dashboard initialTab="downloads" />);

    expect(document.documentElement.dataset.theme).toBe("light");

    fireEvent.click(
      await screen.findByRole("button", {
        name: /Switch to Midnight Dark theme/i,
      }),
    );

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(themeSpy).toHaveBeenCalledWith("dark");

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const themeGroup = screen.getByRole("group", { name: "Theme mode" });
    fireEvent.click(
      within(themeGroup).getByRole("button", { name: /Twilight Light/i }),
    );

    expect(document.documentElement.dataset.theme).toBe("light");
    expect(themeSpy).toHaveBeenCalledWith("light");
  });

  it("renders file-type badges, download duration, and IDM right-click context menu actions", async () => {
    const openFileSpy = vi
      .spyOn(tauriBridge, "openDownloadedFile")
      .mockResolvedValue();
    const deleteFileSpy = vi
      .spyOn(tauriBridge, "deleteDownloadedFile")
      .mockResolvedValue(true);

    vi.spyOn(tauriBridge, "getDownloadsSnapshot").mockResolvedValue({
      items: [
        {
          id: "gid-done-zip",
          gid: "gid-done-zip",
          engine: "aria2",
          url: "https://example.com/archive.zip",
          filename: "archive.zip",
          saveDir: "C:/Users/niand/Downloads",
          filePath: "C:/Users/niand/Downloads/archive.zip",
          totalBytes: 28 * 1024 * 1024,
          completedBytes: 28 * 1024 * 1024,
          speedBytesPerSec: 0,
          progress: 100,
          etaSeconds: null,
          connections: 16,
          status: "complete",
          errorMessage: null,
          createdAtMs: 1_000,
          completedAtMs: 15_000,
          durationSecs: 14,
        },
      ],
      activeCount: 0,
      totalSpeedBytesPerSec: 0,
      overallProgress: 0,
      primaryItem: null,
      aria2Ready: true,
      aria2Error: null,
    });

    render(<Dashboard initialTab="downloads" />);

    const fileRow = await screen.findByText("archive.zip");
    expect(screen.getByTestId("file-type-badge")).toHaveAttribute(
      "data-category",
      "archive",
    );
    expect(screen.getByTestId("download-duration")).toHaveTextContent("14s");

    fireEvent.contextMenu(fileRow);
    const menu = await screen.findByRole("menu");
    expect(menu).toHaveTextContent("Open File");
    expect(menu).toHaveTextContent("Copy Download URL");

    fireEvent.click(screen.getByRole("menuitem", { name: "Open File" }));
    expect(openFileSpy).toHaveBeenCalledWith("gid-done-zip");

    fireEvent.contextMenu(fileRow);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: /Delete File \(Recycle Bin\)/i }),
    );
    expect(deleteFileSpy).toHaveBeenCalledWith("gid-done-zip");
  });

  it("renders segmented chunk progress and expands IDM Transfer Inspector with live per-connection telemetry", async () => {
    const activeItem: tauriBridge.DownloadItem = {
      id: "gid-iso-16",
      gid: "gid-iso-16",
      engine: "aria2",
      url: "https://cdn.example.com/ubuntu-24.04.iso",
      filename: "ubuntu-24.04.iso",
      saveDir: "C:/Users/niand/Downloads",
      filePath: "C:/Users/niand/Downloads/ubuntu-24.04.iso",
      totalBytes: 256 * 1024 * 1024,
      completedBytes: 128 * 1024 * 1024,
      speedBytesPerSec: 16 * 1024 * 1024,
      progress: 50,
      etaSeconds: 8,
      connections: 12,
      maxConnections: 16,
      status: "active",
      phase: "downloading",
      phaseLabel: "12 parallel streams · Direct-offset write",
      numPieces: 256,
      completedPieces: 128,
      pieceLength: 1024 * 1024,
      chunkMap: [100, 100, 50, 0, 100, 25, 0, 100],
      errorMessage: null,
      createdAtMs: 5_000,
    };

    vi.spyOn(tauriBridge, "getDownloadsSnapshot").mockResolvedValue({
      items: [activeItem],
      activeCount: 1,
      totalSpeedBytesPerSec: activeItem.speedBytesPerSec,
      overallProgress: 50,
      primaryItem: activeItem,
      aria2Ready: true,
      aria2Error: null,
    });
    const detailsSpy = vi
      .spyOn(tauriBridge, "getDownloadDetails")
      .mockResolvedValue({
        id: "gid-iso-16",
        engine: "aria2",
        status: "active",
        phase: "downloading",
        phaseLabel: "12 parallel streams · Direct-offset write",
        assemblyMode:
          "Direct-offset write · pieces assemble in place with zero rebuild wait",
        activeConnections: 12,
        maxConnections: 16,
        numPieces: 256,
        completedPieces: 128,
        pieceLength: 1024 * 1024,
        chunkMap: [100, 100, 50, 0, 100, 25, 0, 100],
        servers: [
          {
            index: 1,
            uri: "https://edge-01.cdn.example.com/ubuntu-24.04.iso",
            host: "edge-01.cdn.example.com",
            speedBytesPerSec: 2_400_000,
            status: "receiving",
          },
          {
            index: 2,
            uri: "https://edge-02.cdn.example.com/ubuntu-24.04.iso",
            host: "edge-02.cdn.example.com",
            speedBytesPerSec: 1_900_000,
            status: "receiving",
          },
        ],
      });

    render(<Dashboard initialTab="downloads" />);

    expect(await screen.findByText("ubuntu-24.04.iso")).toBeInTheDocument();
    expect(screen.getByText("Native · 12/16 streams")).toBeInTheDocument();
    expect(screen.getByTestId("downloads-live-streams")).toHaveTextContent(
      "12 streams",
    );
    expect(screen.getByTestId("chunk-progress-segmented")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Transfer details for ubuntu-24.04.iso",
      }),
    );

    const inspector = await screen.findByTestId("download-transfer-inspector");
    expect(detailsSpy).toHaveBeenCalledWith("gid-iso-16");
    expect(inspector).toHaveTextContent("128 / 256 pieces");
    expect(inspector).toHaveTextContent("Direct-offset write");
    expect(await screen.findByTestId("inspector-server-grid")).toHaveTextContent(
      "edge-01.cdn.example.com",
    );
    expect(screen.getByTestId("inspector-server-grid")).toHaveTextContent("#2");
  });

  it("hides video quality presets and pre-fills filename when opening Options for a direct .zip file", async () => {
    vi.spyOn(tauriBridge, "takePendingDownloadPrefill").mockResolvedValue({
      url: "https://drive.usercontent.google.com/download?id=1LpROtL1JCkCEJqiOZo",
      title: "DoAnChuyenNganh.zip",
      artist: "drive.usercontent.google.com",
      sourceApp: "Chrome",
      thumbnailDataUrl: null,
      cookies: "SID=abc",
      referer: "https://drive.google.com/",
      userAgent: "Mozilla/5.0",
      urlSource: "extension",
      engine: "aria2",
      fileSizeBytes: 52 * 1024 * 1024,
    });
    const addSpy = vi.spyOn(tauriBridge, "addDownload").mockResolvedValue(null);

    render(<Dashboard initialTab="downloads" />);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("DoAnChuyenNganh.zip");
    expect(within(dialog).getByLabelText("Download URL")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Save as filename")).toHaveValue(
      "DoAnChuyenNganh.zip",
    );
    expect(
      within(dialog).getByTestId("direct-file-engine-summary"),
    ).toHaveTextContent("Kestrel Native · Up to 16 parallel streams");
    expect(within(dialog).queryByText(/1080p MP4/i)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Audio Only/i)).not.toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole("button", { name: /Start Download/i }),
    );
    await waitFor(() => {
      expect(addSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          url: "https://drive.usercontent.google.com/download?id=1LpROtL1JCkCEJqiOZo",
          filename: "DoAnChuyenNganh.zip",
          forceEngine: "aria2",
          qualityPreset: undefined,
        }),
      );
    });
  });

  it("updates max parallel download connections from Settings", async () => {
    const connSpy = vi
      .spyOn(tauriBridge, "setDownloadConnections")
      .mockResolvedValue({
        autoHideWhenIdle: false,
        defaultDownloadDir: null,
        globalShortcut: "Alt+K",
        theme: "light",
        smartBoostEnabled: false,
        smartBoostThresholdPercent: 85,
        downloadConnections: 8,
      });

    render(<Dashboard initialTab="settings" />);

    const group = await screen.findByRole("group", {
      name: "Max parallel connections",
    });
    expect(within(group).getByRole("button", { name: "16" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(within(group).getByRole("button", { name: "8" }));

    await waitFor(() => {
      expect(connSpy).toHaveBeenCalledWith(8);
      expect(within(group).getByRole("button", { name: "8" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    const autoSortSpy = vi
      .spyOn(tauriBridge, "setAutoCategorizeDownloads")
      .mockResolvedValue({
        autoHideWhenIdle: false,
        defaultDownloadDir: null,
        globalShortcut: "Alt+K",
        theme: "light",
        smartBoostEnabled: false,
        smartBoostThresholdPercent: 85,
        downloadConnections: 8,
        autoCategorizeDownloads: false,
      });
    const autoSortToggle = screen.getByLabelText(
      /Auto-sort downloads into category folders/i,
    );
    expect(autoSortToggle).toBeChecked();
    fireEvent.click(autoSortToggle);
    await waitFor(() => {
      expect(autoSortSpy).toHaveBeenCalledWith(false);
    });
  });

  it("opens Refresh Expired URL modal for failed downloads and submits fresh link or arms Chrome capture", async () => {
    const refreshSpy = vi
      .spyOn(tauriBridge, "refreshDownloadUrl")
      .mockResolvedValue(null);
    const armSpy = vi
      .spyOn(tauriBridge, "armDownloadUrlRefresh")
      .mockResolvedValue({
        id: "gid-expired",
        filename: "dataset-5gb.tar.gz",
        oldUrl: "https://drive.example.com/old?expires=1",
        saveDir: "/downloads",
        armedAtMs: Date.now(),
      });

    vi.spyOn(tauriBridge, "getDownloadsSnapshot").mockResolvedValue({
      items: [
        {
          id: "gid-expired",
          gid: "gid-expired",
          engine: "aria2",
          url: "https://drive.example.com/old?expires=1",
          filename: "dataset-5gb.tar.gz",
          saveDir: "/downloads",
          filePath: "/downloads/dataset-5gb.tar.gz",
          totalBytes: 5 * 1024 * 1024 * 1024,
          completedBytes: 4 * 1024 * 1024 * 1024,
          speedBytesPerSec: 0,
          progress: 80,
          etaSeconds: null,
          connections: 0,
          status: "error",
          errorMessage: "HTTP 403 Forbidden",
          createdAtMs: 1,
        },
      ],
      activeCount: 0,
      totalSpeedBytesPerSec: 0,
      overallProgress: 0,
      primaryItem: null,
      aria2Ready: true,
      aria2Error: null,
    });

    render(<Dashboard initialTab="downloads" />);

    const refreshBtn = await screen.findByRole("button", {
      name: "Refresh expired URL for dataset-5gb.tar.gz",
    });
    fireEvent.click(refreshBtn);

    const dialog = await screen.findByRole("dialog", {
      name: "Refresh Expired Download URL",
    });
    expect(within(dialog).getByText(/80\.0%/)).toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Listen from Chrome" }),
    );
    await waitFor(() => {
      expect(armSpy).toHaveBeenCalledWith("gid-expired");
    });

    const input = within(dialog).getByLabelText("New download link");
    fireEvent.change(input, {
      target: { value: "https://drive.example.com/fresh?token=ok" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Refresh & Resume" }),
    );

    await waitFor(() => {
      expect(refreshSpy).toHaveBeenCalledWith({
        id: "gid-expired",
        newUrl: "https://drive.example.com/fresh?token=ok",
      });
    });
  });

  it("hands off an Unused App from Health Check directly into Uninstaller Step 1 confirmation", async () => {
    vi.spyOn(tauriBridge, "listInstalledApps").mockResolvedValue([
      {
        id: "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Discord",
        displayName: "Discord",
        publisher: "Discord Inc.",
        displayVersion: "1.0.9163",
        installDate: "20260110",
        installLocation: "C:\\Users\\dev\\AppData\\Local\\Discord",
        uninstallString:
          '"C:\\Users\\dev\\AppData\\Local\\Discord\\Update.exe" --uninstall',
        quietUninstallString: null,
        displayIcon: null,
        iconDataUrl: null,
        estimatedSizeKb: 312_000,
        hive: "hkcu",
        registryKeyPath:
          "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Discord",
        architecture: "x64",
      },
    ]);
    vi.spyOn(tauriBridge, "listPendingUninstallSessions").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "checkRunningProcesses").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "checkMsiHealth").mockResolvedValue({
      isMsi: false,
      productGuid: null,
      rewriteIToX: false,
      missingSourceDetected: false,
      missingPath: null,
      reason: null,
    });

    render(<Dashboard initialTab="cleaner" />);

    fireEvent.click(await screen.findByTestId("health-start-btn"));
    await screen.findByTestId("health-report-view");

    fireEvent.click(screen.getByTestId("health-unused-toggle"));
    const discordUninstallBtn = await screen.findByTestId(
      "unused-app-uninstall-Discord",
    );
    fireEvent.click(discordUninstallBtn);

    expect(
      await screen.findByRole("heading", { name: "Deep Uninstaller" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "Uninstall Discord?" }),
    ).toBeInTheDocument();
  });

  it("opens delete confirmation modal on completed download trash click with optional disk removal", async () => {
    const cancelSpy = vi
      .spyOn(tauriBridge, "cancelDownload")
      .mockResolvedValue();
    const deleteFileSpy = vi
      .spyOn(tauriBridge, "deleteDownloadedFile")
      .mockResolvedValue(true);

    vi.spyOn(tauriBridge, "getDownloadsSnapshot").mockResolvedValue({
      items: [
        {
          id: "gid-done-doc",
          gid: "gid-done-doc",
          engine: "aria2",
          url: "https://example.com/report.docx",
          filename: "report.docx",
          saveDir: "C:/Users/dev/Downloads/Documents",
          filePath: "C:/Users/dev/Downloads/Documents/report.docx",
          totalBytes: 2 * 1024 * 1024,
          completedBytes: 2 * 1024 * 1024,
          speedBytesPerSec: 0,
          progress: 100,
          etaSeconds: null,
          connections: 1,
          status: "complete",
          errorMessage: null,
          createdAtMs: 2_000,
          completedAtMs: 5_000,
          durationSecs: 3,
        },
      ],
      activeCount: 0,
      totalSpeedBytesPerSec: 0,
      overallProgress: 0,
      primaryItem: null,
      aria2Ready: true,
      aria2Error: null,
    });

    render(<Dashboard initialTab="downloads" />);

    const trashBtn = await screen.findByRole("button", {
      name: "Cancel or remove report.docx",
    });

    // 1. Default unchecked: removes from list only (calls cancelDownload, NOT deleteDownloadedFile).
    fireEvent.click(trashBtn);
    const modal = await screen.findByTestId("download-delete-confirm-modal");
    expect(modal).toHaveTextContent("C:/Users/dev/Downloads/Documents/report.docx");
    expect(
      screen.getByTestId("download-delete-disk-checkbox"),
    ).not.toBeChecked();

    fireEvent.click(screen.getByTestId("download-delete-confirm-btn"));
    await waitFor(() => {
      expect(cancelSpy).toHaveBeenCalledWith("gid-done-doc");
      expect(deleteFileSpy).not.toHaveBeenCalled();
    });

    // 2. Checked: moves file to Recycle Bin AND removes from list (calls deleteDownloadedFile).
    fireEvent.click(trashBtn);
    const checkbox = await screen.findByTestId("download-delete-disk-checkbox");
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();

    fireEvent.click(screen.getByTestId("download-delete-confirm-btn"));
    await waitFor(() => {
      expect(deleteFileSpy).toHaveBeenCalledWith("gid-done-doc");
    });
  });
});
