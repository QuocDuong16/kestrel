import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../lib/i18n";
import { CleanerView } from "./CleanerView";
import { Dashboard } from "./Dashboard";
import { OnboardingModal } from "./OnboardingModal";
import { UninstallerView } from "./UninstallerView";

describe("OnboardingModal & i18n", () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it("switches language live between English and Vietnamese and completes all 3 steps", async () => {
    const onComplete = vi.fn().mockResolvedValue(undefined);
    const onSelectTheme = vi.fn();
    const onSelectIslandDock = vi.fn().mockResolvedValue(undefined);
    const onInstallFfmpeg = vi.fn().mockResolvedValue(undefined);
    const onDownloadExtension = vi.fn().mockResolvedValue(undefined);

    render(
      <I18nProvider>
        <OnboardingModal
          open
          theme="light"
          islandDock="top"
          islandShortcut="Alt+K"
          captureShortcut="Alt+S"
          ffmpeg={null}
          onSelectTheme={onSelectTheme}
          onSelectIslandDock={onSelectIslandDock}
          onInstallFfmpeg={onInstallFfmpeg}
          onDownloadExtension={onDownloadExtension}
          onComplete={onComplete}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId("onboarding-step-1")).toBeInTheDocument();
    expect(screen.getByText("Choose Your Language & Style")).toBeInTheDocument();

    // Switch live to Vietnamese
    fireEvent.click(screen.getByTestId("onboarding-lang-vi"));
    await waitFor(() => {
      expect(screen.getByText("Chọn ngôn ngữ & phong cách")).toBeInTheDocument();
    });

    // Step 1 -> Step 2
    fireEvent.click(screen.getByTestId("onboarding-next-btn"));
    expect(screen.getByTestId("onboarding-step-2")).toBeInTheDocument();
    expect(screen.getByText("Siêu năng lực tức thì trên Windows")).toBeInTheDocument();

    // Step 2 -> Step 3
    fireEvent.click(screen.getByTestId("onboarding-next-btn"));
    expect(screen.getByTestId("onboarding-step-3")).toBeInTheDocument();
    expect(screen.getByText("Tiện ích mở rộng tùy chọn")).toBeInTheDocument();

    // Finish onboarding
    fireEvent.click(screen.getByTestId("onboarding-finish-btn"));
    await waitFor(() => {
      expect(onComplete).toHaveBeenCalledTimes(1);
    });
  });

  it("renders full Vietnamese translations across Dashboard, Downloads, Cleaner, Uninstaller, and Settings", async () => {
    window.localStorage.setItem("kestrel.lang", "vi");

    const { unmount } = render(
      <I18nProvider>
        <Dashboard initialTab="settings" />
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Ngôn ngữ / Language")).toBeInTheDocument();
      expect(
        screen.getByText("Khởi động Kestrel cùng Windows"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Thư mục tải xuống mặc định"),
      ).toBeInTheDocument();
    });
    unmount();

    const { unmount: unmountCleaner } = render(
      <I18nProvider>
        <CleanerView />
      </I18nProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText("Tăng tốc PC & Dọn dẹp sâu")).toBeInTheDocument();
      expect(screen.getByText("Tăng tốc ngay")).toBeInTheDocument();
      expect(screen.getByText("Kiểm tra sức khỏe")).toBeInTheDocument();
      expect(screen.getByText("Dọn dẹp sâu")).toBeInTheDocument();
    });
    unmountCleaner();

    render(
      <I18nProvider>
        <UninstallerView />
      </I18nProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText("Gỡ cài đặt sâu")).toBeInTheDocument();
      expect(screen.getByText("Ứng dụng máy tính")).toBeInTheDocument();
      expect(screen.getByText("Ứng dụng Store")).toBeInTheDocument();
      expect(screen.getByText("Lối tắt hỏng")).toBeInTheDocument();
    });
  });

  it("shows live FFmpeg percentage, extracting label, error state, and installed badge in Step 3", () => {
    const baseProps = {
      open: true,
      theme: "light" as const,
      islandDock: "top" as const,
      islandShortcut: "Alt+K",
      captureShortcut: "Alt+S",
      onSelectTheme: vi.fn(),
      onSelectIslandDock: vi.fn().mockResolvedValue(undefined),
      onInstallFfmpeg: vi.fn().mockResolvedValue(undefined),
      onDownloadExtension: vi.fn().mockResolvedValue(undefined),
      onComplete: vi.fn().mockResolvedValue(undefined),
    };

    const { rerender } = render(
      <I18nProvider>
        <OnboardingModal
          {...baseProps}
          ffmpeg={{
            installed: false,
            path: null,
            dir: null,
            source: null,
            state: "downloading",
            progress: 42.6,
            message: "Downloading FFmpeg (43%)...",
          }}
        />
      </I18nProvider>,
    );

    // Advance to Step 3
    fireEvent.click(screen.getByTestId("onboarding-next-btn"));
    fireEvent.click(screen.getByTestId("onboarding-next-btn"));

    expect(screen.getByTestId("onboarding-ffmpeg-install-btn")).toHaveTextContent(
      "43%",
    );
    expect(screen.getByTestId("onboarding-ffmpeg-install-btn")).toBeDisabled();
    expect(
      screen.getByRole("progressbar", { name: /FFmpeg/i }),
    ).toHaveAttribute("aria-valuenow", "43");

    rerender(
      <I18nProvider>
        <OnboardingModal
          {...baseProps}
          ffmpeg={{
            installed: false,
            path: null,
            dir: null,
            source: null,
            state: "extracting",
            progress: 92,
            message: "Extracting FFmpeg binary...",
          }}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId("onboarding-ffmpeg-install-btn")).toHaveTextContent(
      "Extracting...",
    );

    rerender(
      <I18nProvider>
        <OnboardingModal
          {...baseProps}
          ffmpeg={{
            installed: false,
            path: null,
            dir: null,
            source: null,
            state: "error",
            progress: null,
            message: "Network timeout",
          }}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId("onboarding-ffmpeg-error")).toHaveTextContent(
      "Network timeout",
    );
    expect(
      screen.getByTestId("onboarding-ffmpeg-install-btn"),
    ).not.toBeDisabled();

    rerender(
      <I18nProvider>
        <OnboardingModal
          {...baseProps}
          ffmpeg={{
            installed: true,
            path: "C:\\Users\\dev\\AppData\\Local\\kestrel\\bin\\ffmpeg.exe",
            dir: "C:\\Users\\dev\\AppData\\Local\\kestrel\\bin",
            source: "managed",
            state: "ready",
            progress: 100,
            message: "FFmpeg installed",
          }}
        />
      </I18nProvider>,
    );
    expect(
      screen.queryByTestId("onboarding-ffmpeg-install-btn"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
  });
});
