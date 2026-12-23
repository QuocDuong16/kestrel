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
    architecture: "64-bit",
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
    architecture: "64-bit",
  },
];

describe("UninstallerView", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("runs the 4-step Revo-style wizard (Confirm -> Scan Mode -> Registry Tree -> Files) and defaults only High leftovers checked", async () => {
    vi.spyOn(tauriBridge, "listInstalledApps").mockResolvedValue(SAMPLE_APPS);
    vi.spyOn(tauriBridge, "listPendingUninstallSessions").mockResolvedValue([]);
    const saveSessionSpy = vi
      .spyOn(tauriBridge, "savePendingUninstallSession")
      .mockResolvedValue([]);
    const clearSessionSpy = vi
      .spyOn(tauriBridge, "clearPendingUninstallSession")
      .mockResolvedValue([]);
    const rpSpy = vi
      .spyOn(tauriBridge, "createPreUninstallRestorePoint")
      .mockResolvedValue({
        created: true,
        note: "System Restore Point created before uninstall.",
      });
    const nativeSpy = vi
      .spyOn(tauriBridge, "runNativeUninstaller")
      .mockResolvedValue({
        appId: "hkcu-discord",
        launchedCommand: "Update.exe --uninstall",
        exitCode: 0,
        succeeded: true,
        message: "Vendor uninstaller completed.",
      });
    const scanSpy = vi.spyOn(tauriBridge, "scanAppLeftovers").mockResolvedValue({
      appId: "hkcu-discord",
      appName: "Discord",
      scanMode: "advanced",
      skippedBlockedCount: 2,
      totalReclaimableBytes: 20 * 1024 * 1024,
      registryKeyCount: 2,
      registryValueCount: 1,
      folderCount: 1,
      fileCount: 0,
      items: [
        {
          id: "high-file-1",
          kind: "directory",
          path: "C:\\Users\\dev\\AppData\\Local\\Discord",
          confidence: "high",
          reason: "Exact previous InstallLocation directory",
          sizeBytes: 20 * 1024 * 1024,
        },
        {
          id: "high-reg-1",
          kind: "registryKey",
          path: "HKCU\\Software\\Classes\\discord",
          confidence: "high",
          reason: "Orphaned URL protocol handler",
          sizeBytes: 0,
        },
        {
          id: "med-reg-1",
          kind: "registryKey",
          path: "HKCU\\Software\\Discord",
          confidence: "medium",
          reason: "Exact application name match in Windows Registry",
          sizeBytes: 0,
        },
        {
          id: "high-val-1",
          kind: "registryValue",
          path: "HKCU\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\Shell\\MuiCache",
          valueName: "C:\\Users\\dev\\AppData\\Local\\Discord\\Discord.exe.FriendlyAppName",
          confidence: "high",
          reason: "Registry value pointing to previous install path",
          sizeBytes: 0,
        },
      ],
    });
    const cleanupSpy = vi
      .spyOn(tauriBridge, "executeLeftoverCleanup")
      .mockResolvedValue({
        backupRegFiles: ["C:\\backups\\01-discord.reg"],
        restorePointCreated: false,
        restorePointNote: "Cleanup step done.",
        trashedFiles: ["C:\\Users\\dev\\AppData\\Local\\Discord"],
        deletedRegistryKeys: ["HKCU\\Software\\Classes\\discord"],
        blockedItems: [],
        failedItems: [],
      });

    render(<UninstallerView />);

    expect(await screen.findByText("Discord")).toBeInTheDocument();
    expect(screen.getByText("VLC media player")).toBeInTheDocument();
    // Main app list no longer shows stray "Scan Leftovers" buttons
    expect(screen.queryByRole("button", { name: "Scan Leftovers" })).not.toBeInTheDocument();

    // Filter by size > 200 MB hides VLC (~160 MB) and keeps Discord (~410 MB)
    fireEvent.change(screen.getByLabelText("Filter by size"), {
      target: { value: "200mb" },
    });
    expect(screen.queryByText("VLC media player")).not.toBeInTheDocument();

    // Step 1: Confirm & Pre-Uninstall
    fireEvent.click(screen.getByRole("button", { name: "Uninstall Discord" }));
    expect(await screen.findByText(/Uninstall Discord\?/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 2: Built-in uninstaller done & choose Advanced scan mode
    expect(await screen.findByText(/Ready to Scan Leftovers — Discord/i)).toBeInTheDocument();
    expect(saveSessionSpy).toHaveBeenCalled();
    expect(rpSpy).toHaveBeenCalledWith("Discord");
    expect(nativeSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("radio", { name: /Advanced/i }));
    fireEvent.click(screen.getByRole("button", { name: "Scan" }));

    // Step 3: Leftover Registry Tree View (High items checked, Medium unchecked)
    expect(await screen.findByTestId("registry-tree-view")).toBeInTheDocument();
    expect(scanSpy).toHaveBeenCalledWith(expect.objectContaining({ id: "hkcu-discord" }), "advanced");

    expect(screen.getByLabelText("Select HKCU\\Software\\Classes\\discord")).toBeChecked();
    expect(screen.getByLabelText("Select HKCU\\Software\\Discord")).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: /Delete Selected \(2\) & Next/i }));

    // Step 4: Leftover Files & Folders
    expect(await screen.findByText(/Found Leftover Files & Folders — Discord/i)).toBeInTheDocument();
    expect(
      screen.getByLabelText("Select C:\\Users\\dev\\AppData\\Local\\Discord"),
    ).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: /Move to Recycle Bin \(1\)/i }));

    await waitFor(() => {
      expect(cleanupSpy).toHaveBeenCalledTimes(2);
      expect(clearSessionSpy).toHaveBeenCalled();
    });
    expect(
      await screen.findByText(/Deep cleanup complete — Discord/),
    ).toBeInTheDocument();
  });

  it("detects running processes in Step 1 Confirm and closes them before uninstalling", async () => {
    vi.spyOn(tauriBridge, "listInstalledApps").mockResolvedValue(SAMPLE_APPS);
    vi.spyOn(tauriBridge, "listPendingUninstallSessions").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "savePendingUninstallSession").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "createPreUninstallRestorePoint").mockResolvedValue({
      created: true,
      note: "Restore point created.",
    });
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

    render(<UninstallerView />);
    expect(await screen.findByText("Discord")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Uninstall Discord" }));

    expect(await screen.findByText(/Discord is currently running/i)).toBeInTheDocument();
    expect(screen.getByText(/Discord\.exe/)).toBeInTheDocument();
    expect(closeSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => {
      expect(closeSpy).toHaveBeenCalledWith([14208]);
      expect(nativeSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("displays a reboot-resilient Resume Leftover Scan banner for interrupted uninstall sessions", async () => {
    vi.spyOn(tauriBridge, "listInstalledApps").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "listPendingUninstallSessions").mockResolvedValue([
      {
        id: "sess-reboot-1",
        app: {
          id: "hkcu-opencode",
          displayName: "OpenCode 2.4.3",
          publisher: "OpenCode",
          displayVersion: "2.4.3",
          installLocation: "C:\\Users\\niand\\AppData\\Local\\Programs\\ai.opencode.desktop",
          uninstallString: null,
          quietUninstallString: null,
          estimatedSizeKb: 890_000,
          installDate: "20261130",
          registryKeyPath: "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\OpenCode",
          hive: "hkcu",
          architecture: "64-bit",
        },
        scanMode: "moderate",
        restorePointCreated: true,
        restorePointNote: "Restore point created before reboot.",
        startedAtMs: 1_764_500_000_000,
      },
    ]);
    const scanSpy = vi.spyOn(tauriBridge, "scanAppLeftovers").mockResolvedValue({
      appId: "hkcu-opencode",
      appName: "OpenCode 2.4.3",
      scanMode: "moderate",
      skippedBlockedCount: 0,
      totalReclaimableBytes: 0,
      items: [],
    });
    vi.spyOn(tauriBridge, "clearPendingUninstallSession").mockResolvedValue([]);

    render(<UninstallerView />);

    const banner = await screen.findByTestId("resume-uninstall-banner");
    expect(banner).toHaveTextContent("OpenCode 2.4.3");

    fireEvent.click(screen.getByRole("button", { name: "Resume Scan" }));
    expect(await screen.findByText(/Resumed Uninstall — OpenCode 2\.4\.3/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Scan" }));
    await waitFor(() => {
      expect(scanSpy).toHaveBeenCalledWith(
        expect.objectContaining({ displayName: "OpenCode 2.4.3" }),
        "moderate",
      );
    });
  });

  it("switches to Store Apps tab to list Microsoft Store packages and Broken Shortcuts tab to clean dead links", async () => {
    vi.spyOn(tauriBridge, "listInstalledApps").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "listPendingUninstallSessions").mockResolvedValue([]);
    const storeSpy = vi.spyOn(tauriBridge, "listStoreApps").mockResolvedValue([
      {
        id: "APPX::SpotifyAB.SpotifyMusic_1.252_x64__zpdnekdrzrea0",
        displayName: "Spotify Music",
        publisher: "Spotify AB",
        displayVersion: "1.252.442.0",
        installLocation: "C:\\Program Files\\WindowsApps\\SpotifyAB.SpotifyMusic",
        uninstallString: "Remove-AppxPackage -Package 'SpotifyAB.SpotifyMusic_1.252_x64__zpdnekdrzrea0'",
        quietUninstallString: null,
        estimatedSizeKb: 248_500,
        installDate: null,
        registryKeyPath: "APPX\\SpotifyAB.SpotifyMusic_zpdnekdrzrea0",
        hive: "appx",
        architecture: "x64",
        packageFullName: "SpotifyAB.SpotifyMusic_1.252_x64__zpdnekdrzrea0",
        packageFamilyName: "SpotifyAB.SpotifyMusic_zpdnekdrzrea0",
      },
    ]);
    const shortcutItem: tauriBridge.BrokenShortcutItem = {
      id: "lnk-1",
      name: "Old Game.lnk",
      shortcutPath: "C:\\Users\\Public\\Desktop\\Old Game.lnk",
      targetPath: "D:\\Games\\OldGame\\Game.exe",
      locationLabel: "Public Desktop",
      sizeBytes: 1_536,
      modifiedAtMs: 1_765_000_000_000,
      requiresElevation: true,
    };
    const scanShortcutSpy = vi
      .spyOn(tauriBridge, "scanBrokenShortcuts")
      .mockResolvedValue({
        items: [shortcutItem],
        scannedCount: 28,
        skippedCount: 4,
      });
    const cleanShortcutSpy = vi
      .spyOn(tauriBridge, "cleanupBrokenShortcuts")
      .mockResolvedValue({
        backupRegFiles: [],
        restorePointCreated: false,
        restorePointNote: "",
        trashedFiles: [shortcutItem.shortcutPath],
        deletedRegistryKeys: [],
        blockedItems: [],
        failedItems: [],
      });

    render(<UninstallerView />);

    // 1. Switch to Store Apps sub-tab
    fireEvent.click(await screen.findByRole("tab", { name: /store apps/i }));
    await waitFor(() => {
      expect(storeSpy).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText("Spotify Music")).toBeInTheDocument();

    // 2. Switch to Broken Shortcuts sub-tab and clean the broken link
    fireEvent.click(screen.getByRole("tab", { name: /broken shortcuts/i }));
    await waitFor(() => {
      expect(scanShortcutSpy).toHaveBeenCalledTimes(1);
    });
    const panel = await screen.findByTestId("broken-shortcuts-panel");
    expect(panel).toHaveTextContent("Old Game.lnk");
    expect(panel).toHaveTextContent("D:\\Games\\OldGame\\Game.exe");
    expect(panel).toHaveTextContent("Admin");

    fireEvent.click(
      screen.getByRole("button", { name: /move 1 to recycle bin/i }),
    );
    await waitFor(() => {
      expect(cleanShortcutSpy).toHaveBeenCalledWith([shortcutItem]);
    });
  });

  it("auto-detects broken MSI source (WinGet %TEMP%) and offers 1-click Force Uninstall & Scan", async () => {
    const brokenMsiApp: tauriBridge.InstalledApp = {
      id: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{26A24AE4-039D-4CA4-87B4-2F32180111F0}",
      displayName: "cloudflared",
      publisher: "Cloudflare",
      displayVersion: "2025.8.1",
      installLocation: "C:\\Program Files (x86)\\cloudflared",
      uninstallString: "MsiExec.exe /I{26A24AE4-039D-4CA4-87B4-2F32180111F0}",
      quietUninstallString: null,
      estimatedSizeKb: 66_800,
      installDate: "20251203",
      registryKeyPath:
        "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{26A24AE4-039D-4CA4-87B4-2F32180111F0}",
      hive: "hklm",
      architecture: "32-bit",
    };

    vi.spyOn(tauriBridge, "listInstalledApps").mockResolvedValue([brokenMsiApp]);
    vi.spyOn(tauriBridge, "listPendingUninstallSessions").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "savePendingUninstallSession").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "checkRunningProcesses").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "checkMsiHealth").mockResolvedValue({
      isMsi: true,
      productGuid: "{26A24AE4-039D-4CA4-87B4-2F32180111F0}",
      rewriteIToX: true,
      missingSourceDetected: true,
      missingPath: "C:\\Users\\duongnvq\\AppData\\Local\\Temp\\WinGet\\",
      reason:
        "Original MSI installer folder in %TEMP% (e.g. WinGet) was deleted.",
    });
    vi.spyOn(tauriBridge, "createPreUninstallRestorePoint").mockResolvedValue({
      created: true,
      note: "Restore point created.",
    });
    const nativeSpy = vi.spyOn(tauriBridge, "runNativeUninstaller");
    const scanSpy = vi.spyOn(tauriBridge, "scanAppLeftovers").mockResolvedValue({
      appId: brokenMsiApp.id,
      appName: brokenMsiApp.displayName,
      scanMode: "moderate",
      skippedBlockedCount: 0,
      totalReclaimableBytes: 0,
      items: [
        {
          id: "msi-reg-1",
          kind: "registryKey",
          path: brokenMsiApp.registryKeyPath,
          confidence: "high",
          reason: "Lingering Windows Uninstall entry",
          sizeBytes: 0,
        },
        {
          id: "msi-prod-1",
          kind: "registryKey",
          path: "HKLM\\SOFTWARE\\Classes\\Installer\\Products\\4EA42A62D9304AC4784BF2238110110F",
          confidence: "high",
          reason: "Windows Installer (MSI) product registration key",
          sizeBytes: 0,
        },
      ],
    });

    render(<UninstallerView />);
    expect(await screen.findByText("cloudflared")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Uninstall cloudflared" }));

    expect(
      await screen.findByTestId("broken-msi-autodetect-banner"),
    ).toHaveTextContent(/Temp\\WinGet/i);
    expect(screen.getByText(/Auto-fix: \/I → \/X/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("force-uninstall-msi-btn"));

    await waitFor(() => {
      expect(scanSpy).toHaveBeenCalledWith(brokenMsiApp, "moderate");
    });
    expect(nativeSpy).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/4EA42A62D9304AC4784BF2238110110F/),
    ).toBeInTheDocument();
  });

  it("tags Microsoft Store bloatware and executes sequential Batch Uninstall", async () => {
    vi.spyOn(tauriBridge, "listInstalledApps").mockResolvedValue(SAMPLE_APPS);
    vi.spyOn(tauriBridge, "listPendingUninstallSessions").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "listStoreApps").mockResolvedValue([
      {
        id: "store-clipchamp",
        displayName: "Microsoft Clipchamp",
        publisher: "Microsoft Corporation",
        displayVersion: "3.1.0",
        installLocation: "C:\\Program Files\\WindowsApps\\Clipchamp.Clipchamp",
        uninstallString: "powershell -Command Remove-AppxPackage",
        quietUninstallString: null,
        estimatedSizeKb: 245_000,
        installDate: null,
        registryKeyPath: "APPX\\Clipchamp.Clipchamp",
        hive: "appx",
        architecture: "x64",
        packageFullName: "Clipchamp.Clipchamp_3.1.0_x64__yxz26nhyzhsrt",
        packageFamilyName: "Clipchamp.Clipchamp_yxz26nhyzhsrt",
      },
      {
        id: "store-bingnews",
        displayName: "Microsoft News",
        publisher: "Microsoft Corporation",
        displayVersion: "4.55.0",
        installLocation: "C:\\Program Files\\WindowsApps\\Microsoft.BingNews",
        uninstallString: "powershell -Command Remove-AppxPackage",
        quietUninstallString: null,
        estimatedSizeKb: 82_000,
        installDate: null,
        registryKeyPath: "APPX\\Microsoft.BingNews",
        hive: "appx",
        architecture: "x64",
        packageFullName: "Microsoft.BingNews_4.55.0_x64__8wekyb3d8bbwe",
        packageFamilyName: "Microsoft.BingNews_8wekyb3d8bbwe",
      },
      {
        id: "store-whatsapp",
        displayName: "WhatsApp",
        publisher: "WhatsApp Inc.",
        displayVersion: "2.24.0",
        installLocation: "C:\\Program Files\\WindowsApps\\WhatsApp",
        uninstallString: "powershell -Command Remove-AppxPackage",
        quietUninstallString: null,
        estimatedSizeKb: 160_000,
        installDate: null,
        registryKeyPath: "APPX\\WhatsApp",
        hive: "appx",
        architecture: "x64",
        packageFullName: "5319275A.WhatsAppDesktop_2.24.0_x64__cv1g1gvanyjgm",
        packageFamilyName: "5319275A.WhatsAppDesktop_cv1g1gvanyjgm",
      },
    ]);
    const rpSpy = vi
      .spyOn(tauriBridge, "createPreUninstallRestorePoint")
      .mockResolvedValue({
        created: true,
        note: "Restore point created before batch uninstall.",
      });
    const nativeSpy = vi
      .spyOn(tauriBridge, "runNativeUninstaller")
      .mockImplementation(async (app) => ({
        appId: app.id,
        launchedCommand: "Remove-AppxPackage",
        exitCode: 0,
        succeeded: true,
        message: `Removed ${app.displayName}`,
      }));

    render(<UninstallerView />);
    expect(await screen.findByText("Discord")).toBeInTheDocument();

    // Switch to Store Apps tab
    fireEvent.click(screen.getByRole("tab", { name: /store apps/i }));
    expect(await screen.findByText("Microsoft Clipchamp")).toBeInTheDocument();
    expect(screen.getByTestId("store-bloatware-filter-btn")).toHaveTextContent(
      /Bloatware \(2\)/i,
    );

    // Select all bloatware in 1 click -> opens Batch Mode with 2 apps selected
    fireEvent.click(screen.getByTestId("store-select-bloatware-btn"));
    expect(screen.getByTestId("uninstaller-batch-bar")).toHaveTextContent(
      /2 app\(s\) selected/i,
    );

    // Launch Batch Uninstall panel and confirm
    fireEvent.click(screen.getByTestId("uninstaller-batch-run-btn"));
    expect(await screen.findByTestId("batch-uninstall-panel")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("batch-start-confirm-btn"));

    await waitFor(() => {
      expect(rpSpy).toHaveBeenCalledTimes(1);
      expect(nativeSpy).toHaveBeenCalledTimes(2);
    });
    expect(
      await screen.findByText(/Batch Uninstall Complete \(2\/2\)/i),
    ).toBeInTheDocument();
  });

  it("starts and finishes an Installation Monitor trace, displays Traced badges, and uninstalls using scanTracedLeftovers", async () => {
    const sampleTrace: tauriBridge.TracedProgram = {
      id: "trace-vlc-1",
      displayName: "VLC media player",
      publisher: "VideoLAN",
      displayVersion: "3.0.21",
      installerPath: "C:\\Downloads\\vlc-3.0.21-win64.exe",
      iconDataUrl: null,
      matchedAppId: "hklm-vlc",
      installLocation: "C:\\Program Files\\VideoLAN\\VLC",
      uninstallString: "\"C:\\Program Files\\VideoLAN\\VLC\\uninstall.exe\"",
      tracedAtMs: 1_700_000_000_000,
      durationSecs: 24,
      files: [
        {
          path: "C:\\Program Files\\VideoLAN\\VLC",
          isDir: true,
          sizeBytes: 120_000_000,
          childCount: 84,
        },
        {
          path: "C:\\Users\\dev\\Desktop\\VLC.lnk",
          isDir: false,
          sizeBytes: 1_400,
          childCount: 0,
        },
      ],
      registryEntries: [
        {
          path: "HKLM\\SOFTWARE\\VideoLAN\\VLC",
          valueName: null,
          isKey: true,
        },
      ],
      totalSizeBytes: 120_001_400,
    };

    vi.spyOn(tauriBridge, "listInstalledApps").mockResolvedValue(SAMPLE_APPS);
    vi.spyOn(tauriBridge, "listPendingUninstallSessions").mockResolvedValue([]);
    const listTracedSpy = vi
      .spyOn(tauriBridge, "listTracedPrograms")
      .mockResolvedValue([]);
    vi.spyOn(tauriBridge, "getActiveTraceStatus").mockResolvedValue(
      tauriBridge.EMPTY_TRACE_STATUS,
    );
    const startTraceSpy = vi
      .spyOn(tauriBridge, "startInstallTrace")
      .mockResolvedValue({
        active: true,
        sessionId: "trace-vlc-1",
        appName: "VLC media player",
        installerPath: null,
        mode: "manual",
        startedAtMs: Date.now(),
        elapsedSecs: 5,
        filesDetected: 32,
        dirsDetected: 4,
        watchedRoots: ["C:\\Program Files"],
        installerExited: false,
      });
    const finishTraceSpy = vi
      .spyOn(tauriBridge, "finishInstallTrace")
      .mockImplementation(async () => {
        listTracedSpy.mockResolvedValue([sampleTrace]);
        return sampleTrace;
      });
    const scanTracedSpy = vi
      .spyOn(tauriBridge, "scanTracedLeftovers")
      .mockResolvedValue({
        appId: "hklm-vlc",
        appName: "VLC media player",
        scanMode: "moderate",
        items: [
          {
            id: "traced-dir-1",
            kind: "directory",
            path: "C:\\Program Files\\VideoLAN\\VLC",
            confidence: "high",
            reason: "Recorded during traced installation",
            sizeBytes: 120_000_000,
          },
        ],
        skippedBlockedCount: 0,
        totalReclaimableBytes: 120_000_000,
        registryKeyCount: 0,
        registryValueCount: 0,
        folderCount: 1,
        fileCount: 0,
      });
    vi.spyOn(tauriBridge, "savePendingUninstallSession").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "createPreUninstallRestorePoint").mockResolvedValue({
      created: true,
      note: "Restore point created.",
    });
    vi.spyOn(tauriBridge, "runNativeUninstaller").mockResolvedValue({
      appId: "hklm-vlc",
      launchedCommand: "uninstall.exe",
      exitCode: 0,
      succeeded: true,
      message: "Uninstaller finished.",
    });

    render(<UninstallerView />);
    expect(await screen.findByText("VLC media player")).toBeInTheDocument();

    // Open Trace Install modal, switch to Manual Trace, start
    fireEvent.click(screen.getByTestId("uninstaller-trace-install-btn"));
    fireEvent.click(screen.getByRole("radio", { name: /Manual Trace/i }));
    fireEvent.change(screen.getByLabelText("Program name"), {
      target: { value: "VLC media player" },
    });
    fireEvent.click(screen.getByTestId("trace-modal-start-btn"));

    await waitFor(() => {
      expect(startTraceSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: "manual",
          customName: "VLC media player",
        }),
      );
    });

    // Active trace banner appears with Finish & Save
    expect(await screen.findByTestId("active-trace-banner")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("active-trace-finish-btn"));

    await waitFor(() => {
      expect(finishTraceSpy).toHaveBeenCalledTimes(1);
    });

    // Automatically switches to Traced Programs tab and shows saved trace
    expect(
      await screen.findByRole("button", { name: "Uninstall traced VLC media player" }),
    ).toBeInTheDocument();

    // Switch back to Desktop Apps -> matching app displays Traced badge
    fireEvent.click(screen.getByRole("tab", { name: /Desktop Apps/i }));
    expect(
      await screen.findByTestId("app-traced-badge-hklm-vlc"),
    ).toBeInTheDocument();

    // Uninstall matching Desktop App -> Step 2 uses scanTracedLeftovers
    fireEvent.click(screen.getByRole("button", { name: "Uninstall VLC media player" }));
    expect(await screen.findByText(/Uninstall VLC media player\?/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(
      await screen.findByText(/Using Traced Installation Log/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Scan" }));

    await waitFor(() => {
      expect(scanTracedSpy).toHaveBeenCalledWith(
        "trace-vlc-1",
        true,
        "moderate",
        expect.objectContaining({ id: "hklm-vlc" }),
      );
    });
  });

  it("matches an unlinked reinstall trace (like revosetup with 0 Registry) to the installed Desktop App via file paths and cleans up the trace log after uninstall", async () => {
    const revoApp: tauriBridge.InstalledApp = {
      id: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Revo Uninstaller",
      displayName: "Revo Uninstaller 2.7.5",
      publisher: "VS Revo Group, Ltd.",
      displayVersion: "2.7.5",
      installLocation: "C:\\Program Files\\VS Revo Group\\Revo Uninstaller\\",
      uninstallString: "\"C:\\Program Files\\VS Revo Group\\Revo Uninstaller\\unins000.exe\"",
      quietUninstallString: null,
      estimatedSizeKb: 33_500,
      installDate: "20261223",
      registryKeyPath: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Revo Uninstaller",
      hive: "hklm",
      architecture: "64-bit",
    };

    const unlinkedTrace: tauriBridge.TracedProgram = {
      id: "trace-revo-reinstall",
      displayName: "revosetup",
      publisher: null,
      displayVersion: null,
      installerPath: "C:\\Users\\dev\\Downloads\\revosetup.exe",
      iconDataUrl: null,
      matchedAppId: null,
      installLocation: null,
      uninstallString: null,
      tracedAtMs: 1_700_000_000_000,
      durationSecs: 18,
      files: [
        {
          path: "C:\\Program Files\\VS Revo Group\\Revo Uninstaller\\RevoUnin.exe",
          isDir: false,
          sizeBytes: 12_000_000,
          childCount: 0,
        },
        {
          path: "C:\\Program Files\\VS Revo Group\\Revo Uninstaller\\unins000.exe",
          isDir: false,
          sizeBytes: 3_000_000,
          childCount: 0,
        },
      ],
      registryEntries: [],
      totalSizeBytes: 15_000_000,
    };

    vi.spyOn(tauriBridge, "listInstalledApps").mockResolvedValue([revoApp]);
    vi.spyOn(tauriBridge, "listPendingUninstallSessions").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "listTracedPrograms").mockResolvedValue([unlinkedTrace]);
    vi.spyOn(tauriBridge, "getActiveTraceStatus").mockResolvedValue(
      tauriBridge.EMPTY_TRACE_STATUS,
    );
    vi.spyOn(tauriBridge, "savePendingUninstallSession").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "clearPendingUninstallSession").mockResolvedValue([]);
    vi.spyOn(tauriBridge, "createPreUninstallRestorePoint").mockResolvedValue({
      created: true,
      note: "Restore point created.",
    });
    const nativeSpy = vi
      .spyOn(tauriBridge, "runNativeUninstaller")
      .mockResolvedValue({
        appId: revoApp.id,
        launchedCommand: "unins000.exe",
        exitCode: 0,
        succeeded: true,
        message: "Uninstaller finished.",
      });
    const scanTracedSpy = vi
      .spyOn(tauriBridge, "scanTracedLeftovers")
      .mockResolvedValue({
        appId: revoApp.id,
        appName: revoApp.displayName,
        scanMode: "moderate",
        items: [
          {
            id: "revo-file-1",
            kind: "file",
            path: "C:\\Program Files\\VS Revo Group\\Revo Uninstaller\\RevoUnin.exe",
            confidence: "high",
            reason: "Recorded during traced installation",
            sizeBytes: 12_000_000,
          },
        ],
        skippedBlockedCount: 0,
        totalReclaimableBytes: 12_000_000,
        registryKeyCount: 0,
        registryValueCount: 0,
        folderCount: 0,
        fileCount: 1,
      });
    vi.spyOn(tauriBridge, "executeLeftoverCleanup").mockResolvedValue({
      backupRegFiles: [],
      restorePointCreated: false,
      restorePointNote: "Done",
      trashedFiles: ["C:\\Program Files\\VS Revo Group\\Revo Uninstaller\\RevoUnin.exe"],
      deletedRegistryKeys: [],
      blockedItems: [],
      failedItems: [],
    });
    const deleteTraceSpy = vi
      .spyOn(tauriBridge, "deleteTracedProgram")
      .mockResolvedValue();

    render(<UninstallerView />);

    // Desktop Apps tab immediately links Revo Uninstaller 2.7.5 to the `revosetup` trace!
    expect(await screen.findByText("Revo Uninstaller 2.7.5")).toBeInTheDocument();
    expect(
      screen.getByTestId(`app-traced-badge-${revoApp.id}`),
    ).toBeInTheDocument();

    // Switch to Traced Programs tab and click Uninstall on `revosetup`
    fireEvent.click(screen.getByTestId("uninstaller-traced-tab"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Uninstall traced revosetup" }),
    );

    // Opens Step 1 for the matched Revo Uninstaller 2.7.5 (not synthetic portable `revosetup`)!
    expect(
      await screen.findByText(/Uninstall Revo Uninstaller 2\.7\.5\?/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => {
      expect(nativeSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: revoApp.id }),
      );
    });

    fireEvent.click(await screen.findByRole("button", { name: "Scan" }));
    await waitFor(() => {
      expect(scanTracedSpy).toHaveBeenCalledWith(
        "trace-revo-reinstall",
        true,
        "moderate",
        expect.objectContaining({ id: revoApp.id }),
      );
    });

    fireEvent.click(
      await screen.findByRole("button", { name: /Move to Recycle Bin \(1\)/i }),
    );

    await waitFor(() => {
      expect(deleteTraceSpy).toHaveBeenCalledWith("trace-revo-reinstall");
    });
  });
});
