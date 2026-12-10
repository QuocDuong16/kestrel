import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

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

    fireEvent.click(
      screen.getByRole("button", { name: /download current media/i }),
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
});
