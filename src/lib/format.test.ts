import { describe, expect, it } from "vitest";

import { extractHost, formatBytes, formatEta, formatSpeed } from "./format";

describe("format helpers", () => {
  it("formats byte counts and transfer speeds cleanly", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1.50 KB");
    expect(formatBytes(15 * 1024 * 1024)).toBe("15.0 MB");
    expect(formatSpeed(10 * 1024 * 1024)).toBe("10.0 MB/s");
  });

  it("formats ETA values and extracts URL hostnames", () => {
    expect(formatEta(null)).toBe("--:--");
    expect(formatEta(65)).toBe("01:05");
    expect(formatEta(3665)).toBe("1:01:05");
    expect(extractHost("https://releases.ubuntu.com/24.04/ubuntu.iso")).toBe(
      "releases.ubuntu.com",
    );
  });
});
