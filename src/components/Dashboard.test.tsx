import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Dashboard } from "./Dashboard";

describe("Dashboard", () => {
  it("opens on the requested tab and switches between Downloads and Uninstaller", async () => {
    render(<Dashboard initialTab="downloads" />);

    expect(
      await screen.findByText("browser-preview"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Downloads" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Uninstaller" }));

    expect(
      screen.getByRole("heading", { name: "Deep Uninstaller" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/System32/i)).toBeInTheDocument();
  });
});
