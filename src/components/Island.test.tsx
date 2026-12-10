import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Island } from "./Island";
import * as tauriBridge from "../lib/tauri";

describe("Island", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders collapsed pill initially and expands on hover to show Downloads and Uninstaller", async () => {
    const expandSpy = vi
      .spyOn(tauriBridge, "setIslandExpanded")
      .mockResolvedValue();

    render(<Island />);

    const island = screen.getByTestId("dynamic-island");
    expect(island).toHaveAttribute("data-expanded", "false");
    expect(screen.getByTestId("island-clock-compact")).toBeInTheDocument();

    fireEvent.mouseEnter(island);

    expect(island).toHaveAttribute("data-expanded", "true");
    expect(expandSpy).toHaveBeenCalledWith(true);
    expect(
      await screen.findByRole("button", { name: /downloads/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /uninstaller/i }),
    ).toBeInTheDocument();
  });

  it("opens lazy dashboard on the requested tab when clicking action buttons", async () => {
    vi.spyOn(tauriBridge, "setIslandExpanded").mockResolvedValue();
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
});
