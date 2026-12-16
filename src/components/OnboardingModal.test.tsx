import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../lib/i18n";
import { OnboardingModal } from "./OnboardingModal";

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
});
