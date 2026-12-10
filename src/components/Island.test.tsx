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

  it("renders SMTC media pill and exposes Play/Pause/Next controls on hover", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    vi.spyOn(tauriBridge, "getMediaStatus").mockResolvedValue({
      active: true,
      title: "Midnight City",
      artist: "M83",
      sourceApp: "Spotify",
      playbackState: "playing",
      canNext: true,
      canPrevious: true,
    });
    const playPauseSpy = vi
      .spyOn(tauriBridge, "controlMediaPlayPause")
      .mockResolvedValue();

    render(<Island />);

    expect(await screen.findByTestId("island-media-pill")).toHaveTextContent(
      "Midnight City",
    );
    const island = screen.getByTestId("dynamic-island");
    fireEvent.mouseEnter(island);

    const pauseMediaBtn = await screen.findByRole("button", {
      name: /pause media/i,
    });
    fireEvent.click(pauseMediaBtn);
    expect(playPauseSpy).toHaveBeenCalledTimes(1);
  });

  it("queues a download immediately when a URL is dropped onto the Dynamic Island", async () => {
    vi.spyOn(tauriBridge, "setIslandMode").mockResolvedValue();
    const addSpy = vi.spyOn(tauriBridge, "addDownload").mockResolvedValue(null);

    render(<Island />);

    const island = screen.getByTestId("dynamic-island");
    fireEvent.drop(island, {
      dataTransfer: {
        getData: (type: string) =>
          type === "text/uri-list" ? "https://example.com/release.zip" : "",
      },
    });

    await waitFor(() => {
      expect(addSpy).toHaveBeenCalledWith({
        url: "https://example.com/release.zip",
      });
    });
    expect(await screen.findByTestId("island-toast")).toHaveTextContent(
      /Queued:/i,
    );
  });
});
