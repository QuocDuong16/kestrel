import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UninstallerView } from "./UninstallerView";
import * as tauriBridge from "../lib/tauri";

const SAMPLE_APPS: tauriBridge.InstalledApp[] = [
  {
    id: "hklm-vlc",
    displayName: "VLC media player",
    publisher: "VideoLAN",
    displayVersion: "3.0.21",
    installLocation: "C:\\Program Files\\VideoLAN\\VLC",
    uninstallString: "\"C:\\Program Files\\VideoLAN\\VLC\\uninstall.exe\"",
    quietUninstallString: null,
    estimatedSizeKb: 164_500,
    installDate: "20260704",
    registryKeyPath: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\VLC",
    hive: "hklm",
  },
  {
    id: "hkcu-discord",
    displayName: "Discord",
    publisher: "Discord Inc.",
    displayVersion: "1.0.9175",
    installLocation: "C:\\Users\\dev\\AppData\\Local\\Discord",
    uninstallString: "\"C:\\Users\\dev\\AppData\\Local\\Discord\\Update.exe\" --uninstall",
    quietUninstallString: null,
    estimatedSizeKb: 420_000,
    installDate: "20260918",
    registryKeyPath: "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Discord",
    hive: "hkcu",
  },
];

describe("UninstallerView", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("filters apps by publisher and size, runs 2-step uninstall, and defaults only High leftovers checked", async () => {
    vi.spyOn(tauriBridge, "listInstalledApps").mockResolvedValue(SAMPLE_APPS);
    const nativeSpy = vi
      .spyOn(tauriBridge, "runNativeUninstaller")
      .mockResolvedValue({
        appId: "hkcu-discord",
        launchedCommand: "Update.exe --uninstall",
        exitCode: 0,
        succeeded: true,
        message: "Vendor uninstaller completed.",
      });
    vi.spyOn(tauriBridge, "scanAppLeftovers").mockResolvedValue({
      appId: "hkcu-discord",
      appName: "Discord",
      skippedBlockedCount: 2,
      totalReclaimableBytes: 60 * 1024 * 1024,
      items: [
        {
          id: "high-1",
          kind: "directory",
          path: "C:\\Users\\dev\\AppData\\Local\\Discord",
          confidence: "high",
          reason: "Exact previous InstallLocation directory",
          sizeBytes: 20 * 1024 * 1024,
        },
        {
          id: "med-1",
          kind: "registryKey",
          path: "HKCU\\Software\\Discord",
          confidence: "medium",
          reason: "Exact application name match in Windows Registry",
          sizeBytes: 0,
        },
      ],
    });
    const cleanupSpy = vi
      .spyOn(tauriBridge, "executeLeftoverCleanup")
      .mockResolvedValue({
        backupRegFiles: ["C:\\backups\\01-discord.reg"],
        restorePointCreated: true,
        restorePointNote: "System Restore Point created.",
        trashedFiles: ["C:\\Users\\dev\\AppData\\Local\\Discord"],
        deletedRegistryKeys: [],
        blockedItems: [],
        failedItems: [],
      });

    render(<UninstallerView />);

    expect(await screen.findByText("Discord")).toBeInTheDocument();
    expect(screen.getByText("VLC media player")).toBeInTheDocument();

    // Filter by size > 200 MB hides VLC (~160 MB) and keeps Discord (~410 MB)
    fireEvent.change(screen.getByLabelText("Filter by size"), {
      target: { value: "200mb" },
    });
    expect(screen.queryByText("VLC media player")).not.toBeInTheDocument();
    expect(screen.getByText("Discord")).toBeInTheDocument();

    // Step 1 -> Step 2 dry-run preview
    fireEvent.click(screen.getByRole("button", { name: "Uninstall Discord" }));

    expect(await screen.findByText(/Dry-Run Leftover Preview/)).toBeInTheDocument();
    expect(nativeSpy).toHaveBeenCalledTimes(1);

    // High item is checked by default; Medium item is unchecked by default!
    const highCheckbox = screen.getByLabelText(
      "Select C:\\Users\\dev\\AppData\\Local\\Discord",
    );
    const medCheckbox = screen.getByLabelText("Select HKCU\\Software\\Discord");
    expect(highCheckbox).toBeChecked();
    expect(medCheckbox).not.toBeChecked();

    // Confirm moving only the 1 selected High item to Recycle Bin
    fireEvent.click(
      screen.getByRole("button", { name: /Move to Recycle Bin \(1\)/i }),
    );

    await waitFor(() => {
      expect(cleanupSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          appId: "hkcu-discord",
          createRestorePoint: true,
          selectedItems: [expect.objectContaining({ id: "high-1" })],
        }),
      );
    });

    expect(
      await screen.findByText(/Deep cleanup complete — Discord/),
    ).toBeInTheDocument();
  });

  it("warns when target app processes are running and closes them only after user confirmation", async () => {
    vi.spyOn(tauriBridge, "listInstalledApps").mockResolvedValue(SAMPLE_APPS);
    vi.spyOn(tauriBridge, "checkRunningProcesses").mockResolvedValue([
      {
        pid: 14208,
        name: "Discord.exe",
        exePath: "C:\\Users\\dev\\AppData\\Local\\Discord\\Discord.exe",
      },
    ]);
    const closeSpy = vi
      .spyOn(tauriBridge, "closeRunningProcesses")
      .mockResolvedValue({ closedPids: [14208], failedPids: [] });
    const nativeSpy = vi
      .spyOn(tauriBridge, "runNativeUninstaller")
      .mockResolvedValue({
        appId: "hkcu-discord",
        launchedCommand: "Update.exe --uninstall",
        exitCode: 0,
        succeeded: true,
        message: "Vendor uninstaller completed.",
      });
    vi.spyOn(tauriBridge, "scanAppLeftovers").mockResolvedValue({
      appId: "hkcu-discord",
      appName: "Discord",
      skippedBlockedCount: 0,
      totalReclaimableBytes: 0,
      items: [],
    });

    render(<UninstallerView />);
    expect(await screen.findByText("Discord")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Uninstall Discord" }));

    expect(
      await screen.findByText(/Discord is currently running/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Discord.exe")).toBeInTheDocument();
    expect(closeSpy).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: /Close App & Uninstall/i }),
    );

    await waitFor(() => {
      expect(closeSpy).toHaveBeenCalledWith([14208]);
      expect(nativeSpy).toHaveBeenCalledTimes(1);
    });
  });
});
