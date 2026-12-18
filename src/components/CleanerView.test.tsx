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
    vi.spyOn(tauriBridge, "scanDeepCleanupElevated").mockResolvedValue({
      ...SAMPLE_SCAN,
      elevatedScan: true,
    });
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

  it("scans verified Dev Projects and analyzes disk space in Disk Analyzer", async () => {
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
    vi.spyOn(tauriBridge, "scanDeepCleanupElevated").mockResolvedValue({
      ...SAMPLE_SCAN,
      elevatedScan: true,
    });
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

    // Switch to Disk Analyzer tab and run NTFS $MFT scan
    fireEvent.click(screen.getByTestId("cleaner-tab-disk"));
    expect(await screen.findByTestId("disk-volume-select")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("disk-scan-now-btn"));

    expect(await screen.findByText("NTFS $MFT")).toBeInTheDocument();
    expect(screen.getByTestId("disk-treemap-container")).toBeInTheDocument();

    // Inline expand "Users" folder (node 1) via chevron ▸ without leaving root view
    fireEvent.click(screen.getByTestId("disk-expand-1"));
    expect(
      await screen.findByText("ubuntu-26.04.1-desktop-amd64.iso"),
    ).toBeInTheDocument();

    // Export CSV report
    fireEvent.click(screen.getByTestId("disk-export-csv-btn"));
    expect(
      await screen.findByText(/Exported CSV: kestrel-disk-report\.csv/i),
    ).toBeInTheDocument();

    // Switch to Top Files mode & test age filter
    fireEvent.click(screen.getByTestId("disk-mode-files"));
    expect(
      await screen.findByText("ubuntu-26.04.1-desktop-amd64.iso"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("disk-age-filter-30"));

    // Switch to File Types breakdown
    fireEvent.click(screen.getByTestId("disk-mode-types"));
    expect(await screen.findByText(".vhdx")).toBeInTheDocument();

    // Switch to Duplicates view -> runs 3-stage $MFT + SHA-256 finder
    fireEvent.click(screen.getByTestId("disk-mode-duplicates"));
    expect(
      await screen.findByText("ubuntu-26.04.1-desktop-amd64 (copy).iso"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("dup-select-extras-btn"));
    expect(screen.getByTestId("dup-trash-selected-btn")).not.toBeDisabled();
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
    const elevatedPayload = {
      ...SAMPLE_SCAN,
      elevatedScan: true,
      targets: [
        ...SAMPLE_SCAN.targets,
        {
          id: "chrome-cache",
          category: "appCache" as const,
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
    };
    vi.spyOn(tauriBridge, "scanDeepCleanup").mockResolvedValue(elevatedPayload);
    vi.spyOn(tauriBridge, "scanDeepCleanupElevated").mockResolvedValue(
      elevatedPayload,
    );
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

    const closeBtn = await screen.findByTestId("close-and-clean-chrome-cache");
    expect(screen.getByText(/In Use · chrome\.exe/i)).toBeInTheDocument();

    fireEvent.click(closeBtn);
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
    vi.spyOn(tauriBridge, "scanDeepCleanupElevated").mockResolvedValue({
      ...SAMPLE_SCAN,
      elevatedScan: true,
    });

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

    // Renders report view with Health Score, Admin Verified badge, and Startup Apps live switch
    expect(await screen.findByTestId("health-report-view")).toBeInTheDocument();
    expect(screen.getByTestId("health-score-value")).toHaveTextContent("79");
    expect(screen.getByTestId("health-admin-verified-badge")).toHaveTextContent(
      "Admin Verified",
    );
    expect(
      screen.getByRole("switch", { name: "Toggle Discord startup" }),
    ).toHaveAttribute("aria-checked", "true");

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

  it("runs standard scan when opening Deep Cleanup and only triggers UAC when clicking Scan as Admin", async () => {
    vi.spyOn(tauriBridge, "getSystemGlance").mockResolvedValue({
      cpuPercent: 14,
      memoryPercent: 60,
      memoryUsedBytes: 9_000_000_000,
      memoryTotalBytes: 16_000_000_000,
      netDownBytesPerSec: 0,
      netUpBytesPerSec: 0,
    });
    vi.spyOn(tauriBridge, "getSystemDriveInfo").mockResolvedValue(
      SAMPLE_SCAN.driveInfo,
    );
    const stdScanSpy = vi
      .spyOn(tauriBridge, "scanDeepCleanup")
      .mockResolvedValue({
        ...SAMPLE_SCAN,
        elevatedScan: false,
        targets: [
          ...SAMPLE_SCAN.targets,
          {
            id: "win-temp",
            category: "windowsSystem",
            title: "Windows System Temp",
            description: "System-wide temp files older than 15 minutes.",
            path: "C:\\Windows\\Temp",
            sizeBytes: 0,
            fileCount: 0,
            requiresElevation: true,
            recommendedChecked: false,
            accessDenied: true,
          },
        ],
      });
    const adminScanSpy = vi
      .spyOn(tauriBridge, "scanDeepCleanupElevated")
      .mockResolvedValue({
        ...SAMPLE_SCAN,
        totalReclaimableBytes: 4_340_000_000,
        elevatedScan: true,
        targets: [
          ...SAMPLE_SCAN.targets,
          {
            id: "win-temp",
            category: "windowsSystem",
            title: "Windows System Temp",
            description: "System-wide temp files older than 15 minutes.",
            path: "C:\\Windows\\Temp",
            sizeBytes: 220_000_000,
            fileCount: 84,
            requiresElevation: true,
            recommendedChecked: true,
            accessDenied: false,
          },
        ],
      });

    render(<CleanerView />);
    // Must NOT prompt UAC while sitting on Health Check tab.
    expect(adminScanSpy).not.toHaveBeenCalled();

    // Switching to Deep Cleanup runs standard user-space scan without surprise UAC.
    fireEvent.click(screen.getByRole("tab", { name: /deep cleanup/i }));
    await waitFor(() => {
      expect(stdScanSpy).toHaveBeenCalledTimes(1);
    });
    expect(adminScanSpy).not.toHaveBeenCalled();
    expect(await screen.findByTestId("admin-scan-callout")).toHaveTextContent(
      /1 protected · Scan as Admin/i,
    );
    expect(screen.getByText("Admin required")).toBeInTheDocument();

    // Clicking "Scan as Admin" explicitly triggers UAC and unlocks Admin Verified measurements.
    fireEvent.click(screen.getByTestId("admin-scan-callout"));
    await waitFor(() => {
      expect(adminScanSpy).toHaveBeenCalledTimes(1);
    });
    expect(
      await screen.findByTestId("deep-clean-admin-verified-badge"),
    ).toHaveTextContent("Admin Verified");
    expect(screen.queryByTestId("admin-scan-callout")).not.toBeInTheDocument();

    // Cleaning afterward must preserve Admin Verified instead of regressing to admin-scan-callout.
    vi.spyOn(tauriBridge, "executeDeepCleanup").mockResolvedValue({
      freedBytes: 220_000_000,
      deletedFiles: 84,
      skippedFiles: 0,
      clearedTargets: ["win-temp"],
      failedTargets: [],
    });
    vi.spyOn(tauriBridge, "scanDeepCleanup").mockResolvedValue({
      ...SAMPLE_SCAN,
      elevatedScan: false,
      targets: [
        ...SAMPLE_SCAN.targets,
        {
          id: "win-temp",
          category: "windowsSystem",
          title: "Windows System Temp",
          description: "System-wide temp files older than 15 minutes.",
          path: "C:\\Windows\\Temp",
          sizeBytes: 0,
          fileCount: 0,
          requiresElevation: true,
          recommendedChecked: false,
          accessDenied: true,
        },
      ],
    });
    fireEvent.click(screen.getByTestId("deep-clean-execute-btn"));
    expect(await screen.findByTestId("deep-clean-report")).toHaveTextContent(
      /84 files deleted/i,
    );
    expect(
      screen.getByTestId("deep-clean-admin-verified-badge"),
    ).toHaveTextContent("Admin Verified");
    expect(screen.queryByTestId("admin-scan-callout")).not.toBeInTheDocument();
  });

  it("displays Network Diagnostics sparkline, opt-in Usage Traces (unchecked by default), and Unused Apps -> Uninstaller handoff", async () => {
    vi.spyOn(tauriBridge, "getSystemGlance").mockResolvedValue({
      cpuPercent: 16,
      memoryPercent: 55,
      memoryUsedBytes: 8_800_000_000,
      memoryTotalBytes: 16_384_000_000,
      netDownBytesPerSec: 860_000,
      netUpBytesPerSec: 140_000,
    });
    vi.spyOn(tauriBridge, "getSystemDriveInfo").mockResolvedValue(
      SAMPLE_SCAN.driveInfo,
    );
    const cleanTracesSpy = vi
      .spyOn(tauriBridge, "cleanUsageTraces")
      .mockResolvedValue({
        cleanedItems: 9,
        freedBytes: 42_000,
        clearedIds: ["trace-recent-access"],
        errors: [
          "Chrome/Edge History is locked by a running browser — close the browser first.",
        ],
      });
    const closeBrowserTracesSpy = vi
      .spyOn(tauriBridge, "closeBrowsersAndCleanTraces")
      .mockResolvedValue({
        cleanedItems: 37,
        freedBytes: 16_500_000,
        clearedIds: ["trace-chrome-history", "trace-chrome-session"],
        errors: [],
      });
    const openUninstallerSpy = vi.fn();

    render(<CleanerView onOpenUninstallerApp={openUninstallerSpy} />);
    fireEvent.click(screen.getByTestId("health-start-btn"));
    await screen.findByTestId("health-report-view");

    // 1. Expand Network Check -> adapter info + live SVG sparkline
    fireEvent.click(screen.getByTestId("health-network-toggle"));
    const netPanel = await screen.findByTestId("health-network-details");
    expect(netPanel).toHaveTextContent("Intel(R) Ethernet Controller I226-V");
    expect(netPanel).toHaveTextContent("192.168.1.5");
    expect(netPanel).toHaveTextContent("255.255.255.0");
    expect(netPanel).toHaveTextContent("192.168.1.1");
    expect(screen.getByTestId("health-network-sparkline")).toBeInTheDocument();

    // 2. Expand Usage Traces -> strictly unchecked by default; clean only opted-in trace
    fireEvent.click(screen.getByTestId("health-traces-toggle"));
    const recentCb = await screen.findByTestId(
      "trace-checkbox-trace-recent-access",
    );
    const historyCb = screen.getByTestId(
      "trace-checkbox-trace-chrome-history",
    );
    expect(recentCb).not.toBeChecked();
    expect(historyCb).not.toBeChecked();
    expect(screen.getByTestId("health-clean-traces-btn")).toBeDisabled();

    fireEvent.click(recentCb);
    fireEvent.click(screen.getByTestId("health-clean-traces-btn"));
    await waitFor(() => {
      expect(cleanTracesSpy).toHaveBeenCalledWith(["trace-recent-access"]);
    });
    expect(await screen.findByTestId("health-traces-report")).toHaveTextContent(
      /Cleared 9 usage trace/i,
    );
    expect(screen.getByTestId("health-traces-errors")).toHaveTextContent(
      /locked by a running browser/i,
    );

    // 2b. Clicking Close Browser & Clean gracefully closes browsers & cleans browser traces
    fireEvent.click(
      await screen.findByTestId("health-close-browser-clean-traces-btn"),
    );
    await waitFor(() => {
      expect(closeBrowserTracesSpy).toHaveBeenCalledWith([
        "trace-chrome-history",
        "trace-chrome-session",
      ]);
    });

    // 3. Expand Unused Apps -> clicking Uninstall hands off exact app to Deep Uninstaller
    fireEvent.click(screen.getByTestId("health-unused-toggle"));
    const winscpBtn = await screen.findByTestId(
      "unused-app-uninstall-WinSCP 6.7.1",
    );
    fireEvent.click(winscpBtn);
    expect(openUninstallerSpy).toHaveBeenCalledWith(
      "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\WinSCP",
      "WinSCP 6.7.1",
    );
  });

  it("lists grouped running apps in Processes tab, filters by search, and ends an app cleanly", async () => {
    vi.spyOn(tauriBridge, "getSystemGlance").mockResolvedValue({
      cpuPercent: 18,
      memoryPercent: 84,
      memoryUsedBytes: 13_700_000_000,
      memoryTotalBytes: 16_384_000_000,
      netDownBytesPerSec: 0,
      netUpBytesPerSec: 0,
    });
    vi.spyOn(tauriBridge, "getSystemDriveInfo").mockResolvedValue(
      SAMPLE_SCAN.driveInfo,
    );

    const listSpy = vi
      .spyOn(tauriBridge, "listRunningApps")
      .mockResolvedValueOnce([
        {
          id: "c:\\program files\\google\\chrome\\application\\chrome.exe",
          displayName: "Google Chrome",
          exeName: "chrome.exe",
          exePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          iconDataUrl: null,
          memoryBytes: 2_580_000_000,
          processCount: 28,
          pids: [4102, 4128],
          hasVisibleWindow: true,
        },
        {
          id: "c:\\users\\dev\\discord.exe",
          displayName: "Discord",
          exeName: "Discord.exe",
          exePath: "C:\\Users\\dev\\Discord.exe",
          iconDataUrl: null,
          memoryBytes: 384_000_000,
          processCount: 6,
          pids: [6100],
          hasVisibleWindow: true,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: "c:\\users\\dev\\discord.exe",
          displayName: "Discord",
          exeName: "Discord.exe",
          exePath: "C:\\Users\\dev\\Discord.exe",
          iconDataUrl: null,
          memoryBytes: 384_000_000,
          processCount: 6,
          pids: [6100],
          hasVisibleWindow: true,
        },
      ]);

    const endSpy = vi.spyOn(tauriBridge, "endRunningApp").mockResolvedValue({
      displayName: "Google Chrome",
      exeName: "chrome.exe",
      closedCount: 28,
      freedBytes: 2_580_000_000,
      stillRunningCount: 0,
      note: "Ended Google Chrome (28 process(es)).",
    });

    render(<CleanerView initialSubTab="processes" />);

    expect(await screen.findByTestId("process-row-chrome.exe")).toBeInTheDocument();
    expect(screen.getByTestId("process-row-discord.exe")).toBeInTheDocument();
    expect(listSpy).toHaveBeenCalledTimes(1);

    // Filter down to Chrome
    fireEvent.change(screen.getByTestId("processes-search-input"), {
      target: { value: "chrome" },
    });
    expect(screen.queryByTestId("process-row-discord.exe")).not.toBeInTheDocument();

    // End Google Chrome (visible foreground app requires inline confirmation first)
    const endChromeBtn = screen.getByTestId("end-process-btn-chrome.exe");
    fireEvent.click(endChromeBtn);
    expect(endSpy).not.toHaveBeenCalled();
    expect(endChromeBtn).toHaveTextContent(/Confirm\?/i);

    fireEvent.click(endChromeBtn);
    await waitFor(() => {
      expect(endSpy).toHaveBeenCalledWith(
        "chrome.exe",
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "Google Chrome",
      );
    });
    expect(await screen.findByTestId("processes-end-banner")).toHaveTextContent(
      /Ended Google Chrome \(28 processes\)/i,
    );
  });

  it("opens Empty Recycle Bin confirmation modal and empties permanently on confirm", async () => {
    vi.spyOn(tauriBridge, "getSystemGlance").mockResolvedValue({
      cpuPercent: 15,
      memoryPercent: 54,
      memoryUsedBytes: 8_500_000_000,
      memoryTotalBytes: 16_000_000_000,
      netDownBytesPerSec: 0,
      netUpBytesPerSec: 0,
    });
    vi.spyOn(tauriBridge, "getSystemDriveInfo").mockResolvedValue(
      SAMPLE_SCAN.driveInfo,
    );
    vi.spyOn(tauriBridge, "getRecycleBinInfo").mockResolvedValue({
      sizeBytes: 2_150_000_000,
      itemCount: 19,
    });
    const emptySpy = vi
      .spyOn(tauriBridge, "emptyRecycleBinNow")
      .mockResolvedValue({
        freedBytes: 2_150_000_000,
        removedItems: 19,
      });

    render(<CleanerView />);
    const binBtn = await screen.findByTestId("cleaner-empty-recycle-bin-btn");
    fireEvent.click(binBtn);

    const modal = await screen.findByTestId("empty-recycle-bin-modal");
    expect(modal).toHaveTextContent(/19 items/i);
    expect(modal).toHaveTextContent(/cannot be undone/i);

    // Must not empty until the user explicitly confirms
    expect(emptySpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("confirm-empty-recycle-bin-btn"));
    await waitFor(() => {
      expect(emptySpy).toHaveBeenCalledTimes(1);
    });
    expect(
      await screen.findByTestId("cleaner-recycle-bin-banner"),
    ).toHaveTextContent(/19 item\(s\) permanently deleted/i);
  });
});
