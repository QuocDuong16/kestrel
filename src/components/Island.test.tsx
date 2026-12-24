import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../lib/i18n";
import { Island } from "./Island";
import * as tauriBridge from "../lib/tauri";

const SAMPLE_ACTIVE_DOWNLOAD: tauriBridge.DownloadItem = {
  id: "gid-1",
  gid: "gid-1",
  engine: "aria2",
  url: "https://example.com/ubuntu.iso",
  filename: "ubuntu.iso",
  saveDir: "/downloads",
  filePath: "/downloads/ubuntu.iso",
  totalBytes: 100 * 1024 * 1024,
  completedBytes: 50 * 1024 * 1024,
  speedBytesPerSec: 12 * 1024 * 1024,
  progress: 50,
  etaSeconds: 4,
  connections: 16,
  status: "active",
  errorMessage: null,
  createdAtMs: 1,
};

describe("Island", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders collapsed pill initially and expands on hover to show Downloads and Uninstaller", async () => {
    const modeSpy = vi
      .spyOn(tauriBridge, "setIslandMode")
      .mockResolvedValue();

    render(<Island />);

    const island = screen.getByTestId("dynamic-island");
    expect(island).toHaveAttribute("data-expanded", "false");
    expect(screen.getByTestId("island-clock-compact")).toBeInTheDocument();

    fireEvent.mouseEnter(island);

    expect(island).toHaveAttribute("data-expanded", "true");
    expect(modeSpy).toHaveBeenCalledWith("expanded");
    expect(
      await screen.findByRole("button", { name: /downloads/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /uninstaller/i }),
    ).toBeInTheDocument();
  });

  it("opens lazy dashboard on the requested tab when clicking action buttons", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    const openSpy = vi
      .spyOn(tauriBridge, "openDashboard")
      .mockResolvedValue();

    render(<Island />);

    const island = screen.getByTestId("dynamic-island");
    fireEvent.click(island);

    const uninstallerBtn = await screen.findByRole("button", {
      name: /uninstaller/i,
    });
    fireEvent.click(uninstallerBtn);
    expect(openSpy).toHaveBeenCalledWith("uninstaller");
    await waitFor(() => {
      expect(island).toHaveAttribute("data-expanded", "false");
    });
  });

  it("auto-expands to compact download status pill and exposes Pause & Open Folder on hover", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    vi.spyOn(tauriBridge, "getDownloadsSnapshot").mockResolvedValue({
      items: [SAMPLE_ACTIVE_DOWNLOAD],
      activeCount: 1,
      totalSpeedBytesPerSec: 12 * 1024 * 1024,
      overallProgress: 50,
      primaryItem: SAMPLE_ACTIVE_DOWNLOAD,
      aria2Ready: true,
      aria2Error: null,
    });
    const pauseSpy = vi
      .spyOn(tauriBridge, "pauseDownload")
      .mockResolvedValue();
    const folderSpy = vi
      .spyOn(tauriBridge, "openDownloadFolder")
      .mockResolvedValue();

    render(<Island />);

    expect(await screen.findByTestId("island-download-speed")).toHaveTextContent(
      "12.0 MB/s",
    );

    const island = screen.getByTestId("dynamic-island");
    expect(island).toHaveAttribute("data-mode", "active");

    fireEvent.mouseEnter(island);

    const pauseBtn = await screen.findByRole("button", { name: /pause/i });
    fireEvent.click(pauseBtn);
    expect(pauseSpy).toHaveBeenCalledWith("gid-1");

    const folderBtn = screen.getByRole("button", { name: /folder/i });
    fireEvent.click(folderBtn);
    expect(folderSpy).toHaveBeenCalledWith("gid-1");
  });

  it("does not shrink the host window synchronously in useEffect when collapsing from expanded", async () => {
    const modeSpy = vi
      .spyOn(tauriBridge, "setIslandMode")
      .mockResolvedValue();

    render(<Island />);

    const island = screen.getByTestId("dynamic-island");
    fireEvent.click(island);
    expect(island).toHaveAttribute("data-expanded", "true");
    expect(await screen.findByRole("button", { name: /downloads/i })).toBeInTheDocument();

    modeSpy.mockClear();

    // Trigger collapse via Escape: useEffect must NOT immediately call setIslandMode("idle")
    // before Framer Motion's onAnimationComplete fires.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(island).toHaveAttribute("data-expanded", "false");
    expect(modeSpy).not.toHaveBeenCalledWith("idle");
  });

  it("renders SMTC media pill with animated visualizer, flips Play/Pause icon immediately, and opens Downloads", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    vi.spyOn(tauriBridge, "getMediaStatus").mockResolvedValue({
      active: true,
      title: "Midnight City",
      artist: "M83",
      sourceApp: "Spotify",
      playbackState: "playing",
      canNext: true,
      canPrevious: true,
      thumbnailDataUrl: null,
      positionSeconds: 75,
      durationSeconds: 243,
    });
    const playPauseSpy = vi
      .spyOn(tauriBridge, "controlMediaPlayPause")
      .mockResolvedValue({
        active: true,
        title: "Midnight City",
        artist: "M83",
        sourceApp: "Spotify",
        playbackState: "paused",
        canNext: true,
        canPrevious: true,
        thumbnailDataUrl: null,
        positionSeconds: 75,
        durationSeconds: 243,
      });
    const mediaDownloadSpy = vi
      .spyOn(tauriBridge, "openMediaDownloadOptions")
      .mockResolvedValue();

    render(<Island />);

    expect(await screen.findByTestId("island-media-pill")).toHaveTextContent(
      "Midnight City",
    );
    expect(screen.getByTestId("island-audio-visualizer")).toHaveAttribute(
      "data-playing",
      "true",
    );

    const island = screen.getByTestId("dynamic-island");
    fireEvent.mouseEnter(island);

    expect(await screen.findByText("1:15")).toBeInTheDocument();
    expect(screen.getByText("4:03")).toBeInTheDocument();

    const pauseMediaBtn = await screen.findByRole("button", {
      name: /pause media/i,
    });
    fireEvent.click(pauseMediaBtn);
    expect(playPauseSpy).toHaveBeenCalledTimes(1);

    // Icon & accessible label flip immediately to Play media and expanded visualizer rests.
    expect(
      await screen.findByRole("button", { name: /play media/i }),
    ).toBeInTheDocument();
    await waitFor(() => {
      const visualizers = screen.getAllByTestId("island-audio-visualizer");
      expect(visualizers.at(-1)).toHaveAttribute("data-playing", "false");
    });

    const openDashboardSpy = vi
      .spyOn(tauriBridge, "openDashboard")
      .mockResolvedValue();

    fireEvent.click(
      screen.getByRole("button", { name: /open downloads dashboard/i }),
    );
    expect(openDashboardSpy).toHaveBeenCalledWith("downloads");
    expect(mediaDownloadSpy).not.toHaveBeenCalled();

    fireEvent.mouseEnter(island);
    fireEvent.click(
      await screen.findByRole("button", { name: /download current media/i }),
    );
    expect(mediaDownloadSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Midnight City",
        artist: "M83",
      }),
    );
  });

  it("stages an IDM-style Quick Download Card on Dynamic Island when a URL is dropped and starts on confirm", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    const stageSpy = vi
      .spyOn(tauriBridge, "stageDownloadIntercept")
      .mockResolvedValue({
        id: "icpt-drop-1",
        url: "https://example.com/release.zip",
        filename: "release.zip",
        host: "example.com",
        fileSizeBytes: 52 * 1024 * 1024,
        engine: "aria2",
        saveDir: "C:\\Users\\niand\\Downloads",
        source: "drop",
      });
    const confirmSpy = vi
      .spyOn(tauriBridge, "confirmInterceptDownload")
      .mockResolvedValue(null);

    render(<Island />);

    const island = screen.getByTestId("dynamic-island");
    fireEvent.drop(island, {
      dataTransfer: {
        getData: (type: string) =>
          type === "text/uri-list" ? "https://example.com/release.zip" : "",
      },
    });

    await waitFor(() => {
      expect(stageSpy).toHaveBeenCalledWith({
        url: "https://example.com/release.zip",
        source: "drop",
      });
    });

    const card = await screen.findByTestId("island-intercept-card");
    expect(card).toHaveTextContent("release.zip");
    expect(card).toHaveTextContent("Downloads");

    fireEvent.click(screen.getByRole("button", { name: /start download/i }));
    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalledWith("icpt-drop-1", undefined);
    });
  });

  it("shows inline video quality presets inside Dynamic Island for intercepted video links", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    vi.spyOn(tauriBridge, "getPendingIntercepts").mockResolvedValue([
      {
        id: "icpt-yt-1",
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        filename: "Mark Rober Lightning Steak.mp4",
        host: "www.youtube.com",
        fileSizeBytes: null,
        engine: "ytdlp",
        saveDir: "C:\\Users\\niand\\Downloads",
        source: "Chrome",
      },
    ]);
    const confirmSpy = vi
      .spyOn(tauriBridge, "confirmInterceptDownload")
      .mockResolvedValue(null);

    render(<Island />);

    const card = await screen.findByTestId("island-intercept-card");
    expect(card).toHaveTextContent("Mark Rober Lightning Steak.mp4");

    fireEvent.click(screen.getByRole("button", { name: "1080p" }));
    fireEvent.click(screen.getByRole("button", { name: /start download/i }));

    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalledWith("icpt-yt-1", "1080p");
    });
  });

  it("samples System Glance only while expanded and renders CPU, RAM, and network rates", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    const glanceSpy = vi.spyOn(tauriBridge, "getSystemGlance").mockResolvedValue({
      cpuPercent: 24.6,
      memoryPercent: 61.2,
      memoryUsedBytes: 10 * 1024 * 1024 * 1024,
      memoryTotalBytes: 16 * 1024 * 1024 * 1024,
      netDownBytesPerSec: 3_500_000,
      netUpBytesPerSec: 420_000,
    });

    render(<Island />);
    expect(glanceSpy).not.toHaveBeenCalled();

    fireEvent.mouseEnter(screen.getByTestId("dynamic-island"));

    const strip = await screen.findByTestId("system-glance-strip");
    expect(glanceSpy).toHaveBeenCalledTimes(1);
    expect(strip).toHaveTextContent("CPU 25%");
    expect(strip).toHaveTextContent("RAM 61%");
    expect(strip).toHaveTextContent("3.34 MB/s");
    expect(strip).toHaveTextContent("410 KB/s");
  });

  it("opens File Shelf on native file drop, supports drag-out, copy, and video quick convert", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    const videoItem: tauriBridge.ShelfItem = {
      id: "shelf-vid-1",
      name: "demo_clip.mov",
      path: "C:\\Users\\niand\\Videos\\demo_clip.mov",
      kind: "video",
      extension: "mov",
      sizeBytes: 42 * 1024 * 1024,
      isTemp: false,
      textPreview: null,
      addedAtMs: 1000,
    };
    const compressedItem: tauriBridge.ShelfItem = {
      id: "shelf-vid-2",
      name: "demo_clip_compressed.mp4",
      path: "C:\\Users\\niand\\Videos\\demo_clip_compressed.mp4",
      kind: "video",
      extension: "mp4",
      sizeBytes: 8 * 1024 * 1024,
      isTemp: false,
      textPreview: null,
      addedAtMs: 2000,
    };

    const dragRef: {
      current: ((e: tauriBridge.NativeDragDropEvent) => void) | null;
    } = { current: null };
    vi.spyOn(tauriBridge, "onWindowDragDrop").mockImplementation(async (cb) => {
      dragRef.current = cb;
      return () => {};
    });
    const addPathsSpy = vi
      .spyOn(tauriBridge, "addShelfPaths")
      .mockResolvedValue([videoItem]);
    vi.spyOn(tauriBridge, "listShelfItems")
      .mockResolvedValueOnce([])
      .mockResolvedValue([compressedItem, videoItem]);
    const dragOutSpy = vi
      .spyOn(tauriBridge, "startShelfDrag")
      .mockResolvedValue();
    const copySpy = vi
      .spyOn(tauriBridge, "copyShelfItems")
      .mockResolvedValue();
    const convertSpy = vi
      .spyOn(tauriBridge, "convertShelfItems")
      .mockResolvedValue(compressedItem);

    render(<Island />);

    await waitFor(() => {
      expect(dragRef.current).not.toBeNull();
    });

    dragRef.current?.({
      type: "drop",
      paths: [videoItem.path],
    });

    await waitFor(() => {
      expect(addPathsSpy).toHaveBeenCalledWith([videoItem.path]);
    });

    const shelfView = await screen.findByTestId("island-shelf-view");
    expect(shelfView).toHaveTextContent("demo_clip.mov");

    const row = screen.getByTestId("shelf-item-row");
    fireEvent.mouseDown(row, { button: 0 });
    expect(dragOutSpy).toHaveBeenCalledWith(["shelf-vid-1"]);

    fireEvent.click(screen.getByRole("button", { name: /copy demo_clip\.mov/i }));
    await waitFor(() => {
      expect(copySpy).toHaveBeenCalledWith(["shelf-vid-1"]);
    });

    fireEvent.click(screen.getByRole("button", { name: /compress video/i }));
    await waitFor(() => {
      expect(convertSpy).toHaveBeenCalledWith(["shelf-vid-1"], "compress-video");
    });
  });

  it("parks pasted plain text snippets on File Shelf while Island is expanded", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    const snippetItem: tauriBridge.ShelfItem = {
      id: "shelf-txt-1",
      name: "Meeting notes for Zalo",
      path: "/tmp/kestrel/shelf/snippet-1.txt",
      kind: "text",
      extension: "txt",
      sizeBytes: 22,
      isTemp: true,
      textPreview: "Meeting notes for Zalo",
      addedAtMs: 1234,
    };
    const addTextSpy = vi
      .spyOn(tauriBridge, "addShelfText")
      .mockResolvedValue([snippetItem]);

    render(<Island />);
    fireEvent.click(screen.getByTestId("dynamic-island"));
    await screen.findByRole("button", { name: /downloads/i });

    fireEvent.paste(window, {
      clipboardData: {
        items: [],
        getData: (type: string) =>
          type === "text/plain" ? "Meeting notes for Zalo" : "",
      },
    });

    await waitFor(() => {
      expect(addTextSpy).toHaveBeenCalledWith("Meeting notes for Zalo");
    });
    expect(await screen.findByTestId("island-shelf-view")).toHaveTextContent(
      "Meeting notes for Zalo",
    );
  });

  it("opens Focus / Pomodoro Timer, switches presets, starts/pauses, and displays countdown on the compact pill", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();

    render(<Island />);

    const island = screen.getByTestId("dynamic-island");
    fireEvent.click(island);

    fireEvent.click(
      await screen.findByRole("button", { name: "Open Focus Timer" }),
    );

    const focusCard = await screen.findByTestId("island-focus-card");
    expect(focusCard).toBeInTheDocument();
    expect(screen.getByTestId("island-focus-countdown")).toHaveTextContent(
      "25:00",
    );

    // Switch preset to 15m
    fireEvent.click(screen.getByRole("button", { name: "15m" }));
    expect(screen.getByTestId("island-focus-countdown")).toHaveTextContent(
      "15:00",
    );

    // Start focus session
    fireEvent.click(screen.getByTestId("island-focus-primary-btn"));
    expect(screen.getByTestId("island-focus-primary-btn")).toHaveTextContent(
      "Pause",
    );

    // Unpin & collapse to verify the compact pill displays the live Focus countdown
    fireEvent.click(
      screen.getByRole("button", { name: "Unpin and collapse Island" }),
    );
    expect(await screen.findByTestId("island-focus-pill")).toHaveTextContent(
      "Focus",
    );
    expect(screen.getByTestId("island-focus-pill-time")).toHaveTextContent(
      /1[45]:/,
    );
  });

  it("triggers one-tap PC Boost from SystemGlanceStrip and displays freed RAM/temp toast", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    vi.spyOn(tauriBridge, "getSystemGlance").mockResolvedValue({
      cpuPercent: 32,
      memoryPercent: 88,
      memoryUsedBytes: 14_100_000_000,
      memoryTotalBytes: 16_000_000_000,
      netDownBytesPerSec: 0,
      netUpBytesPerSec: 0,
    });
    const boostSpy = vi.spyOn(tauriBridge, "runPcBoost").mockResolvedValue({
      ramBeforeBytes: 14_100_000_000,
      ramAfterBytes: 12_700_000_000,
      freedRamBytes: 1_400_000_000,
      trimmedProcesses: 5,
      freedTempBytes: 310_000_000,
      deletedTempFiles: 40,
      skippedLockedFiles: 2,
      note: "Trimmed 5 apps.",
    });

    render(<Island />);

    const island = screen.getByTestId("dynamic-island");
    fireEvent.click(island);

    const boostBtn = await screen.findByTestId("island-boost-button");
    fireEvent.click(boostBtn);

    await waitFor(() => {
      expect(boostSpy).toHaveBeenCalledTimes(1);
    });
    expect(
      await screen.findByText(/Freed .* RAM · .* temp/i),
    ).toBeInTheDocument();
  });

  it("handles Windows Unified OLE drops for browser images, links, and text snippets", async () => {
    const modeSpy = vi
      .spyOn(tauriBridge, "setIslandMode")
      .mockResolvedValue();
    const unifiedRef: {
      current: ((e: tauriBridge.UnifiedDropEvent) => void) | null;
    } = { current: null };
    vi.spyOn(tauriBridge, "onIslandUnifiedDrop").mockImplementation(
      async (cb) => {
        unifiedRef.current = cb;
        return () => {};
      },
    );
    const stageSpy = vi
      .spyOn(tauriBridge, "stageDownloadIntercept")
      .mockResolvedValue({
        id: "icpt-img-1",
        url: "https://cdn.example.com/photo.png",
        filename: "photo.png",
        host: "cdn.example.com",
        fileSizeBytes: null,
        engine: "aria2",
        saveDir: "C:\\Users\\niand\\Downloads",
        source: "drop",
      });
    const addTextSpy = vi
      .spyOn(tauriBridge, "addShelfText")
      .mockResolvedValue([
        {
          id: "shelf-txt-9",
          name: "Quick browser note",
          path: "/tmp/kestrel/shelf/note.txt",
          kind: "text",
          extension: "txt",
          sizeBytes: 18,
          isTemp: true,
          textPreview: "Quick browser note",
          addedAtMs: 9000,
        },
      ]);

    render(<Island />);

    await waitFor(() => {
      expect(unifiedRef.current).not.toBeNull();
    });

    // Hovering a dragged browser image expands the Island into the image drop zone.
    unifiedRef.current?.({ type: "enter", hint: "image" });
    expect(modeSpy).toHaveBeenCalledWith("expanded");
    expect(await screen.findByTestId("island-url-drop-zone")).toHaveTextContent(
      /Drop image to download/i,
    );

    // Releasing the image stages the Quick Download Card.
    unifiedRef.current?.({
      type: "dropUrl",
      url: "https://cdn.example.com/photo.png",
      isImage: true,
    });
    await waitFor(() => {
      expect(stageSpy).toHaveBeenCalledWith({
        url: "https://cdn.example.com/photo.png",
        source: "drop",
      });
    });
    expect(await screen.findByTestId("island-intercept-card")).toHaveTextContent(
      "photo.png",
    );

    // Dismiss intercept so we can test dropping selected browser text onto the Shelf.
    vi.spyOn(tauriBridge, "dismissInterceptDownload").mockResolvedValue();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(
        screen.queryByTestId("island-intercept-card"),
      ).not.toBeInTheDocument();
    });

    unifiedRef.current?.({ type: "dropText", text: "Quick browser note" });
    await waitFor(() => {
      expect(addTextSpy).toHaveBeenCalledWith("Quick browser note");
    });
    expect(await screen.findByTestId("island-shelf-view")).toHaveTextContent(
      "Quick browser note",
    );
  });

  it("expands a completed download notification into Open File and Open Folder actions on hover", async () => {
    const progressRef: {
      current: ((snap: tauriBridge.DownloadsSnapshot) => void) | null;
    } = { current: null };

    vi.spyOn(tauriBridge, "onDownloadsProgress").mockImplementation(
      async (handler) => {
        progressRef.current = handler;
        return () => {};
      },
    );
    const openFileSpy = vi
      .spyOn(tauriBridge, "openDownloadedFile")
      .mockResolvedValue();
    const openFolderSpy = vi
      .spyOn(tauriBridge, "openDownloadFolder")
      .mockResolvedValue();

    render(<Island />);

    await waitFor(() => {
      expect(progressRef.current).not.toBeNull();
    });

    const baseItem: tauriBridge.DownloadItem = {
      id: "gid-done-1",
      gid: "gid-done-1",
      engine: "aria2",
      url: "https://example.com/archive.zip",
      filename: "archive.zip",
      saveDir: "C:\\Users\\niand\\Downloads\\Compressed",
      filePath: "C:\\Users\\niand\\Downloads\\Compressed\\archive.zip",
      totalBytes: 14_500_000,
      completedBytes: 7_000_000,
      speedBytesPerSec: 5_000_000,
      progress: 48,
      etaSeconds: 2,
      connections: 16,
      status: "active",
      errorMessage: null,
      createdAtMs: 1,
    };

    progressRef.current?.({
      items: [baseItem],
      activeCount: 1,
      totalSpeedBytesPerSec: 5_000_000,
      overallProgress: 48,
      primaryItem: baseItem,
      aria2Ready: true,
      aria2Error: null,
    });

    progressRef.current?.({
      items: [
        {
          ...baseItem,
          status: "complete",
          completedBytes: 14_500_000,
          speedBytesPerSec: 0,
          progress: 100,
          etaSeconds: null,
        },
      ],
      activeCount: 0,
      totalSpeedBytesPerSec: 0,
      overallProgress: 0,
      primaryItem: null,
      aria2Ready: true,
      aria2Error: null,
    });

    expect(await screen.findByTestId("island-toast")).toHaveTextContent(
      "Done: archive.zip",
    );

    // Hovering expands into the Completed Download Card with Open File & Open Folder buttons.
    fireEvent.mouseEnter(screen.getByTestId("dynamic-island"));
    const card = await screen.findByTestId("island-completed-card");
    expect(card).toHaveTextContent("archive.zip");
    expect(card).toHaveTextContent("Downloads/Compressed");

    fireEvent.click(screen.getByTestId("island-completed-open-file"));
    await waitFor(() => {
      expect(openFileSpy).toHaveBeenCalledWith("gid-done-1");
    });

    // Trigger another completion and verify Open Folder button works too.
    progressRef.current?.({
      items: [{ ...baseItem, id: "gid-done-2", status: "active" }],
      activeCount: 1,
      totalSpeedBytesPerSec: 5_000_000,
      overallProgress: 50,
      primaryItem: { ...baseItem, id: "gid-done-2", status: "active" },
      aria2Ready: true,
      aria2Error: null,
    });
    progressRef.current?.({
      items: [{ ...baseItem, id: "gid-done-2", status: "complete", progress: 100 }],
      activeCount: 0,
      totalSpeedBytesPerSec: 0,
      overallProgress: 0,
      primaryItem: null,
      aria2Ready: true,
      aria2Error: null,
    });
    await screen.findByTestId("island-toast");
    fireEvent.mouseEnter(screen.getByTestId("dynamic-island"));
    await screen.findByTestId("island-completed-card");
    fireEvent.click(screen.getByTestId("island-completed-open-folder"));
    await waitFor(() => {
      expect(openFolderSpy).toHaveBeenCalledWith("gid-done-2");
    });
  });

  it("renders vertical Side Notch when docked to edge, exposes drag handle with live snap preview, and recenters to Top", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    vi.spyOn(tauriBridge, "getIslandPosition").mockResolvedValue({
      dock: "right",
      xPermille: 1000,
      yPermille: 450,
    });
    const dragPreviewRef: {
      current?: (preview: tauriBridge.IslandDragPreview) => void;
    } = {};
    vi.spyOn(tauriBridge, "onIslandDragPreview").mockImplementation(
      async (cb) => {
        dragPreviewRef.current = cb;
        return () => {};
      },
    );
    const posListenerRef: {
      current?: (pos: tauriBridge.IslandPosition) => void;
    } = {};
    vi.spyOn(tauriBridge, "onIslandPositionChanged").mockImplementation(
      async (cb) => {
        posListenerRef.current = cb;
        return () => {};
      },
    );
    const startDragSpy = vi
      .spyOn(tauriBridge, "startIslandDrag")
      .mockResolvedValue();
    const resetSpy = vi
      .spyOn(tauriBridge, "resetIslandPosition")
      .mockResolvedValue({ dock: "top", xPermille: 500, yPermille: 360 });

    render(<Island />);

    const island = screen.getByTestId("dynamic-island");
    await waitFor(() => {
      expect(island).toHaveAttribute("data-dock", "right");
    });
    expect(screen.getByTestId("island-side-notch")).toBeInTheDocument();

    // Hover expands the card and reveals the drag handle + Center button.
    fireEvent.mouseEnter(island);
    const dragHandle = await screen.findByTestId("island-drag-handle");
    fireEvent.mouseDown(dragHandle, { button: 0 });

    await waitFor(() => {
      expect(startDragSpy).toHaveBeenCalledTimes(1);
    });

    // Simulate live drag approaching the Left Edge magnetic snap zone.
    dragPreviewRef.current?.({ dragging: true, candidateDock: "left" });
    expect(await screen.findByTestId("island-dock-badge")).toHaveTextContent(
      "← Snap Left Notch",
    );

    // Simulate mouse release -> Rust snaps to Left Edge and ends drag.
    dragPreviewRef.current?.({ dragging: false, candidateDock: null });
    posListenerRef.current?.({ dock: "left", xPermille: 0, yPermille: 480 });
    await waitFor(() => {
      expect(island).toHaveAttribute("data-dock", "left");
    });

    const recenterBtn = screen.getByTestId("island-recenter-btn");
    fireEvent.click(recenterBtn);

    await waitFor(() => {
      expect(resetSpy).toHaveBeenCalledTimes(1);
      expect(island).toHaveAttribute("data-dock", "top");
    });
    expect(screen.queryByTestId("island-recenter-btn")).not.toBeInTheDocument();
  });

  it("syncs Dynamic Island light/dark theme from settings and live app:theme-changed events", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    vi.spyOn(tauriBridge, "getAppSettings").mockResolvedValue({
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      theme: "light",
      islandTheme: "follow",
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      downloadConnections: 16,
      autoCategorizeDownloads: true,
    });
    const themeListenerRef: {
      current?: (payload: tauriBridge.ThemeChangedPayload) => void;
    } = {};
    vi.spyOn(tauriBridge, "onAppThemeChanged").mockImplementation(async (cb) => {
      themeListenerRef.current = cb;
      return () => {};
    });

    render(<Island />);

    await waitFor(() => {
      expect(document.documentElement.dataset.islandTheme).toBe("light");
    });

    // Switching app theme to dark with follow mode flips Island to dark.
    themeListenerRef.current?.({ theme: "dark", islandTheme: "follow" });
    expect(document.documentElement.dataset.islandTheme).toBe("dark");

    // Explicit Always Light override keeps Island light even on dark app theme.
    themeListenerRef.current?.({ theme: "dark", islandTheme: "light" });
    expect(document.documentElement.dataset.islandTheme).toBe("light");
  });

  it("shows mini activity tab switcher during media playback so Capture, Cleaner, Shelf, and Focus remain 1 click away", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    vi.spyOn(tauriBridge, "getMediaStatus").mockResolvedValue({
      active: true,
      title: "Blinding Lights",
      artist: "The Weeknd",
      sourceApp: "YouTube",
      playbackState: "playing",
      canNext: true,
      canPrevious: true,
      thumbnailDataUrl: null,
      positionSeconds: 30,
      durationSeconds: 200,
    });
    const captureSpy = vi
      .spyOn(tauriBridge, "startScreenCapture")
      .mockResolvedValue({
        id: "cap-1",
        width: 1920,
        height: 1080,
        virtualX: 0,
        virtualY: 0,
        frameUrl: "",
        defaultSaveDir: "/Pictures/Kestrel Screenshots",
      });

    render(<Island />);

    expect(await screen.findByTestId("island-media-pill")).toBeInTheDocument();
    const island = screen.getByTestId("dynamic-island");
    fireEvent.mouseEnter(island);

    // Activity tab switcher appears with Playing, Tools, Shelf, and Focus tabs.
    const tabBar = await screen.findByTestId("island-activity-tabs");
    expect(tabBar).toBeInTheDocument();
    expect(screen.getByTestId("island-tab-main")).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Clicking Tools reveals Capture, Cleaner, Downloads, Uninstaller while media plays.
    fireEvent.click(screen.getByTestId("island-tab-tools"));
    expect(screen.getByTestId("island-tab-tools")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const captureBtn = await screen.findByTestId("island-capture-btn");
    expect(captureBtn).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /open pc cleaner/i }),
    ).toBeInTheDocument();

    // Mouse wheel cycles smoothly to Shelf and back to Tools -> Playing.
    vi.spyOn(Date, "now").mockReturnValue(10_000);
    fireEvent.wheel(island, { deltaY: 100 });
    expect(await screen.findByTestId("island-shelf-view")).toBeInTheDocument();
    expect(screen.getByTestId("island-tab-shelf")).toHaveAttribute(
      "aria-selected",
      "true",
    );

    vi.spyOn(Date, "now").mockReturnValue(10_500);
    fireEvent.wheel(island, { deltaY: -100 });
    expect(await screen.findByTestId("island-capture-btn")).toBeInTheDocument();

    // Clicking Capture launches screen capture from the Tools tab.
    fireEvent.click(screen.getByTestId("island-capture-btn"));
    expect(captureSpy).toHaveBeenCalledTimes(1);
  });

  it("falls back to ±10s seek buttons when the source app has no next/previous queue", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    vi.spyOn(tauriBridge, "getMediaStatus").mockResolvedValue({
      active: true,
      title: "Blinding Lights",
      artist: "The Weeknd",
      sourceApp: "YouTube",
      playbackState: "playing",
      canNext: false,
      canPrevious: false,
      thumbnailDataUrl: null,
      positionSeconds: 30,
      durationSeconds: 200,
    });
    const seekSpy = vi
      .spyOn(tauriBridge, "controlMediaSeek")
      .mockResolvedValue(null);

    render(<Island />);
    expect(await screen.findByTestId("island-media-pill")).toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByTestId("dynamic-island"));

    // No dead prev/next buttons: they are replaced by working ±10s controls.
    expect(
      screen.queryByRole("button", { name: "Next track" }),
    ).not.toBeInTheDocument();
    fireEvent.click(await screen.findByTestId("island-media-forward-btn"));
    await waitFor(() => {
      expect(seekSpy).toHaveBeenCalledWith(40);
    });
    fireEvent.click(screen.getByTestId("island-media-rewind-btn"));
    await waitFor(() => {
      // The forward seek updated the position optimistically (30 → 40), so rewind lands on 30.
      expect(seekSpy).toHaveBeenLastCalledWith(30);
    });
  });

  it("jumps a live stream back to the live edge instead of seeking by seconds", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    vi.spyOn(tauriBridge, "getMediaStatus").mockResolvedValue({
      active: true,
      title: "Lofi Girl live",
      artist: "",
      sourceApp: "YouTube",
      playbackState: "playing",
      canNext: false,
      canPrevious: false,
      thumbnailDataUrl: null,
      positionSeconds: 120,
      durationSeconds: null,
    });
    const liveSpy = vi
      .spyOn(tauriBridge, "controlMediaSeekToLive")
      .mockResolvedValue(null);

    render(<Island />);
    expect(await screen.findByTestId("island-media-pill")).toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByTestId("dynamic-island"));

    // A live stream has no duration: no scrub bar, but a LIVE jump button.
    expect(
      screen.queryByTestId("island-media-timeline"),
    ).not.toBeInTheDocument();
    fireEvent.click(await screen.findByTestId("island-media-live-btn"));
    await waitFor(() => {
      expect(liveSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("hides the activity tab switcher in pure idle mode", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();

    render(<Island />);
    fireEvent.mouseEnter(screen.getByTestId("dynamic-island"));

    expect(await screen.findByTestId("island-capture-btn")).toBeInTheDocument();
    expect(
      screen.queryByTestId("island-activity-tabs"),
    ).not.toBeInTheDocument();
  });

  it("shows live Installation Monitor tracing pill on Dynamic Island and finishes with 1 click", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    vi.spyOn(tauriBridge, "getActiveTraceStatus").mockResolvedValue({
      active: true,
      sessionId: "trace-island-1",
      appName: "OBS Studio",
      installerPath: "C:\\Downloads\\OBS-Setup.exe",
      mode: "installer",
      startedAtMs: Date.now() - 42_000,
      elapsedSecs: 42,
      filesDetected: 118,
      dirsDetected: 14,
      watchedRoots: ["C:\\Program Files"],
      installerExited: false,
    });
    const finishSpy = vi
      .spyOn(tauriBridge, "finishInstallTrace")
      .mockResolvedValue({
        id: "trace-island-1",
        displayName: "OBS Studio",
        publisher: "OBS Project",
        displayVersion: "30.2.3",
        installerPath: "C:\\Downloads\\OBS-Setup.exe",
        iconDataUrl: null,
        matchedAppId: null,
        installLocation: "C:\\Program Files\\obs-studio",
        uninstallString: null,
        tracedAtMs: Date.now(),
        durationSecs: 42,
        files: [],
        registryEntries: [],
        totalSizeBytes: 0,
      });

    render(<Island />);

    const pill = await screen.findByTestId("island-tracing-pill");
    expect(pill).toHaveTextContent("+132");
    expect(pill).toHaveTextContent("00:42");

    fireEvent.click(screen.getByTestId("island-finish-trace-btn"));
    await waitFor(() => {
      expect(finishSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("offers 1-click Install & Trace on completed .exe downloads in IslandCompletedCard", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    let progressCb: ((snap: tauriBridge.DownloadsSnapshot) => void) | null =
      null;
    vi.spyOn(tauriBridge, "onDownloadsProgress").mockImplementation(
      async (handler) => {
        progressCb = handler;
        return () => {};
      },
    );
    const startTraceSpy = vi
      .spyOn(tauriBridge, "startInstallTrace")
      .mockResolvedValue({
        active: true,
        sessionId: "trace-dl-1",
        appName: "OBS Setup",
        installerPath: "C:\\Users\\demo\\Downloads\\OBS-Setup.exe",
        mode: "installer",
        startedAtMs: Date.now(),
        elapsedSecs: 0,
        filesDetected: 5,
        dirsDetected: 1,
        watchedRoots: ["C:\\Program Files"],
        installerExited: false,
      });

    render(<Island />);
    await waitFor(() => {
      expect(progressCb).not.toBeNull();
    });

    const completedExe: tauriBridge.DownloadItem = {
      id: "dl-exe-1",
      gid: "dl-exe-1",
      engine: "aria2",
      url: "https://example.com/OBS-Setup.exe",
      filename: "OBS-Setup.exe",
      saveDir: "C:\\Users\\demo\\Downloads",
      filePath: "C:\\Users\\demo\\Downloads\\OBS-Setup.exe",
      totalBytes: 85_000_000,
      completedBytes: 85_000_000,
      speedBytesPerSec: 0,
      progress: 100,
      etaSeconds: null,
      connections: 0,
      status: "complete",
      errorMessage: null,
      createdAtMs: Date.now(),
    };

    progressCb!({
      items: [completedExe],
      activeCount: 0,
      totalSpeedBytesPerSec: 0,
      overallProgress: 100,
      primaryItem: null,
      aria2Ready: true,
      aria2Error: null,
    });

    const island = screen.getByTestId("dynamic-island");
    fireEvent.mouseEnter(island);

    const traceBtn = await screen.findByTestId("island-completed-install-trace");
    fireEvent.click(traceBtn);

    await waitFor(() => {
      expect(startTraceSpy).toHaveBeenCalledWith({
        mode: "installer",
        installerPath: "C:\\Users\\demo\\Downloads\\OBS-Setup.exe",
      });
    });
  });

  it("keeps media:status listener subscribed across language switches and displays incoming media", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    let mediaCb: ((m: tauriBridge.MediaSessionInfo) => void) | null = null;
    let langCb: ((lang: tauriBridge.AppLanguage) => void) | null = null;
    const unlistenMedia = vi.fn();

    const onMediaSpy = vi
      .spyOn(tauriBridge, "onMediaStatus")
      .mockImplementation(async (handler) => {
        mediaCb = handler;
        return unlistenMedia;
      });
    vi.spyOn(tauriBridge, "onAppLanguageChanged").mockImplementation(
      async (handler) => {
        langCb = handler;
        return () => {};
      },
    );

    render(
      <I18nProvider>
        <Island />
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(mediaCb).not.toBeNull();
      expect(langCb).not.toBeNull();
    });
    expect(onMediaSpy).toHaveBeenCalledTimes(1);

    // Switch language live from EN -> VI: media listener must NOT tear down and re-subscribe.
    await act(async () => {
      langCb?.("vi");
    });

    expect(onMediaSpy).toHaveBeenCalledTimes(1);
    expect(unlistenMedia).not.toHaveBeenCalled();

    // Incoming media:status event must reliably show the compact media pill.
    await act(async () => {
      mediaCb?.({
        active: true,
        title: "Shape of You",
        artist: "Ed Sheeran",
        sourceApp: "Chrome",
        playbackState: "playing",
        canNext: true,
        canPrevious: true,
        thumbnailDataUrl: null,
        positionSeconds: 12,
        durationSeconds: 233,
      });
    });

    const pill = await screen.findByTestId("island-media-pill");
    expect(pill).toHaveTextContent("Shape of You");
  });
});
