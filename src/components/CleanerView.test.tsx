import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as tauriBridge from "../lib/tauri";
import { CleanerView } from "./CleanerView";

const SAMPLE_SCAN: tauriBridge.DeepCleanScanResult = {
  totalReclaimableBytes: 4_120_000_000,
  driveInfo: {
    driveLabel: "C:",
    totalBytes: 237_000_000_000,
    usedBytes: 219_000_000_000,
    freeBytes: 18_000_000_000,
    usedPercent: 92.4,
  },
  targets: [
    {
      id: "user-temp",
      category: "safeTemp",
      title: "User Temporary Files",
      description: "Temp files older than 15 minutes.",
      path: "C:\\Users\\dev\\AppData\\Local\\Temp",
      sizeBytes: 420_000_000,
      fileCount: 120,
      requiresElevation: false,
      recommendedChecked: true,
    },
    {
      id: "win-update-cache",
      category: "windowsSystem",
      title: "Windows Update Download Cache",
      description: "Old downloaded Windows Update packages.",
      path: "C:\\Windows\\SoftwareDistribution\\Download",
      sizeBytes: 3_100_000_000,
      fileCount: 450,
      requiresElevation: true,
      recommendedChecked: true,
    },
    {
      id: "dev-pnpm",
      category: "devCache",
      title: "pnpm Global Store",
      description: "Content-addressable package cache.",
      path: "C:\\Users\\dev\\AppData\\Local\\pnpm\\store",
      sizeBytes: 600_000_000,
      fileCount: 900,
      requiresElevation: false,
      recommendedChecked: false,
    },
  ],
};

describe("CleanerView", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.removeItem("kestrel:cleaner-dev-roots");
  });

  it("renders RAM/Drive health, executes Boost Now, and runs Deep Cleanup with UAC indicator", async () => {
    vi.spyOn(tauriBridge, "getSystemGlance").mockResolvedValue({
      cpuPercent: 24,
      memoryPercent: 87,
      memoryUsedBytes: 14_000_000_000,
      memoryTotalBytes: 16_000_000_000,
      netDownBytesPerSec: 0,
      netUpBytesPerSec: 0,
    });
    vi.spyOn(tauriBridge, "getSystemDriveInfo").mockResolvedValue(
      SAMPLE_SCAN.driveInfo,
    );
    vi.spyOn(tauriBridge, "scanDeepCleanup").mockResolvedValue(SAMPLE_SCAN);
    const boostSpy = vi.spyOn(tauriBridge, "runPcBoost").mockResolvedValue({
      ramBeforeBytes: 14_000_000_000,
      ramAfterBytes: 12_500_000_000,
      freedRamBytes: 1_500_000_000,
      trimmedProcesses: 6,
      freedTempBytes: 250_000_000,
      deletedTempFiles: 88,
      skippedLockedFiles: 3,
      note: "Trimmed 6 background apps.",
    });
    const cleanSpy = vi
      .spyOn(tauriBridge, "executeDeepCleanup")
      .mockResolvedValue({
        freedBytes: 3_520_000_000,
        deletedFiles: 570,
        skippedFiles: 2,
        clearedTargets: ["user-temp", "win-update-cache"],
        failedTargets: [],
      });

    render(<CleanerView />);
    fireEvent.click(screen.getByRole("tab", { name: /deep cleanup/i }));

    expect(
      await screen.findByText("Windows Update Download Cache"),
    ).toBeInTheDocument();
    expect(screen.getByText("Admin UAC")).toBeInTheDocument();
    expect(screen.getByText("87%")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("cleaner-boost-now-btn"));
    await waitFor(() => {
      expect(boostSpy).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByTestId("cleaner-boost-banner")).toHaveTextContent(
      /Trimmed 6 background apps/i,
    );

    fireEvent.click(screen.getByTestId("deep-clean-execute-btn"));
    await waitFor(() => {
      expect(cleanSpy).toHaveBeenCalledWith(["user-temp", "win-update-cache"]);
    });
    expect(await screen.findByTestId("deep-clean-report")).toHaveTextContent(
      /570 files deleted/i,
    );
  });

  it("scans verified Dev Projects and Large Files and moves selected items to Recycle Bin", async () => {
    vi.spyOn(tauriBridge, "getSystemGlance").mockResolvedValue({
      cpuPercent: 12,
      memoryPercent: 52,
      memoryUsedBytes: 8_000_000_000,
      memoryTotalBytes: 16_000_000_000,
      netDownBytesPerSec: 0,
      netUpBytesPerSec: 0,
    });
    vi.spyOn(tauriBridge, "getSystemDriveInfo").mockResolvedValue(
      SAMPLE_SCAN.driveInfo,
    );
    vi.spyOn(tauriBridge, "scanDeepCleanup").mockResolvedValue(SAMPLE_SCAN);
    vi.spyOn(tauriBridge, "pickWorkspaceFolder").mockResolvedValue(
      "C:\\Workspace",
    );
    const devScanSpy = vi
      .spyOn(tauriBridge, "scanDevProjects")
      .mockResolvedValue([
        {
          id: "art-1",
          projectName: "old-rust-app",
          kind: "rust-target",
          path: "C:\\Workspace\\old-rust-app\\target",
          sizeBytes: 3_400_000_000,
          lastModifiedMs: 1_700_000_000_000,
          ageDays: 42,
        },
      ]);
    const largeScanSpy = vi
      .spyOn(tauriBridge, "scanLargeFiles")
      .mockResolvedValue([
        {
          id: "lf-1",
          name: "ubuntu-24.04.iso",
          path: "C:\\Users\\dev\\Downloads\\ubuntu-24.04.iso",
          folderLabel: "Downloads",
          extension: "iso",
          sizeBytes: 4_800_000_000,
          modifiedAtMs: 1_700_000_000_000,
        },
      ]);
    const trashSpy = vi
      .spyOn(tauriBridge, "trashCleanerPaths")
      .mockResolvedValue({
        freedBytes: 3_400_000_000,
        deletedFiles: 1,
        skippedFiles: 0,
        clearedTargets: ["C:\\Workspace\\old-rust-app\\target"],
        failedTargets: [],
      });

    render(<CleanerView />);
    fireEvent.click(screen.getByRole("tab", { name: /deep cleanup/i }));
    await screen.findByText("User Temporary Files");

    // Switch to Dev Projects tab
    fireEvent.click(screen.getByRole("tab", { name: /dev projects/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /add workspace folder/i }),
    );
    await waitFor(() => {
      expect(devScanSpy).toHaveBeenCalledWith(["C:\\Workspace"], 14);
    });
    expect(await screen.findByText("old-rust-app")).toBeInTheDocument();

    const devCheckbox = screen.getByRole("checkbox");
    fireEvent.click(devCheckbox);
    fireEvent.click(screen.getByTestId("dev-projects-trash-btn"));
    await waitFor(() => {
      expect(trashSpy).toHaveBeenCalledWith([
        "C:\\Workspace\\old-rust-app\\target",
      ]);
    });

    // Switch to Large Files tab
    fireEvent.click(screen.getByRole("tab", { name: /large files/i }));
    await waitFor(() => {
      expect(largeScanSpy).toHaveBeenCalledWith(200);
    });
    expect(await screen.findByText("ubuntu-24.04.iso")).toBeInTheDocument();
  });

  it("shows In-Use Apps banner for running apps and executes Close & Clean", async () => {
    vi.spyOn(tauriBridge, "getSystemGlance").mockResolvedValue({
      cpuPercent: 18,
      memoryPercent: 64,
      memoryUsedBytes: 10_000_000_000,
      memoryTotalBytes: 16_000_000_000,
      netDownBytesPerSec: 0,
      netUpBytesPerSec: 0,
    });
    vi.spyOn(tauriBridge, "getSystemDriveInfo").mockResolvedValue(
      SAMPLE_SCAN.driveInfo,
    );
    vi.spyOn(tauriBridge, "scanDeepCleanup").mockResolvedValue({
      ...SAMPLE_SCAN,
      targets: [
        ...SAMPLE_SCAN.targets,
        {
          id: "chrome-cache",
          category: "appCache",
          title: "Google Chrome Cache (All Profiles)",
          description: "Web, Service Worker & GPU caches across all profiles.",
          path: "C:\\Users\\dev\\AppData\\Local\\Google\\Chrome\\User Data",
          sizeBytes: 1_240_000_000,
          fileCount: 3820,
          requiresElevation: false,
          recommendedChecked: true,
          isRunning: true,
          runningProcessName: "chrome.exe",
        },
      ],
    });
    const closeAndCleanSpy = vi
      .spyOn(tauriBridge, "closeAndCleanTarget")
      .mockResolvedValue({
        freedBytes: 1_240_000_000,
        deletedFiles: 3820,
        skippedFiles: 0,
        clearedTargets: ["chrome-cache"],
        failedTargets: [],
      });

    render(<CleanerView />);
    fireEvent.click(screen.getByRole("tab", { name: /deep cleanup/i }));

    const card = await screen.findByTestId("in-use-apps-card");
    expect(card).toHaveTextContent(/1 app is in use/i);
    expect(card).toHaveTextContent("chrome.exe");

    fireEvent.click(screen.getByTestId("close-and-clean-chrome-cache"));
    await waitFor(() => {
      expect(closeAndCleanSpy).toHaveBeenCalledWith("chrome-cache");
    });
    expect(await screen.findByTestId("deep-clean-report")).toHaveTextContent(
      /3820 files deleted/i,
    );
  });

  it("runs guided Health Check, toggles reversible Startup Apps, and executes 1-click Optimize", async () => {
    vi.spyOn(tauriBridge, "getSystemGlance").mockResolvedValue({
      cpuPercent: 18,
      memoryPercent: 82,
      memoryUsedBytes: 13_400_000_000,
      memoryTotalBytes: 16_384_000_000,
      netDownBytesPerSec: 0,
      netUpBytesPerSec: 0,
    });
    vi.spyOn(tauriBridge, "getSystemDriveInfo").mockResolvedValue(
      SAMPLE_SCAN.driveInfo,
    );
    vi.spyOn(tauriBridge, "scanDeepCleanup").mockResolvedValue(SAMPLE_SCAN);

    const toggleSpy = vi
      .spyOn(tauriBridge, "toggleStartupApp")
      .mockResolvedValue({
        id: "hkcu:Discord",
        name: "Discord",
        command: "C:\\Users\\dev\\Discord.exe",
        scope: "HKCU",
        registryValueName: "Discord",
        enabled: false,
        protected: false,
        impact: "high",
        toggleable: true,
      });

    const optimizeSpy = vi
      .spyOn(tauriBridge, "executeHealthOptimize")
      .mockResolvedValue({
        freedRamBytes: 1_200_000_000,
        trimmedProcesses: 12,
        dnsFlushed: false,
        cleanupFreedBytes: 1_100_000_000,
        cleanupDeletedFiles: 400,
        disabledStartupCount: 0,
        removedShortcutsCount: 1,
        errors: [],
      });

    render(<CleanerView />);

    // Starts on Health Check idle screen with Start Health Check button
    expect(screen.getByTestId("health-idle-view")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("health-start-btn"));

    // Renders report view with Health Score and Startup Apps (unchecked by default)
    expect(await screen.findByTestId("health-report-view")).toBeInTheDocument();
    expect(screen.getByTestId("health-score-value")).toHaveTextContent("79");
    expect(
      screen.getByRole("checkbox", { name: "Disable Discord on optimize" }),
    ).not.toBeChecked();

    // Reversible inline toggle for Startup Apps
    fireEvent.click(
      screen.getByRole("switch", { name: "Toggle Discord startup" }),
    );
    await waitFor(() => {
      expect(toggleSpy).toHaveBeenCalledWith("hkcu:Discord", false);
    });

    // Execute 1-click Optimize Selected
    fireEvent.click(screen.getByTestId("health-optimize-btn"));
    await waitFor(() => {
      expect(optimizeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          runRamBoost: true,
          flushDns: false,
          cleanupTargetIds: ["user_temp", "browser_caches"],
          disableStartupIds: [],
        }),
      );
    });
    expect(
      await screen.findByTestId("health-optimize-banner"),
    ).toHaveTextContent(/Optimization complete/i);
  });
});
