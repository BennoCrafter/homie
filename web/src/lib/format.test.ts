import { describe, expect, it } from "vitest";
import { ago, bytes, duration, percent } from "./format";

describe("format", () => {
  it("bytes", () => {
    expect(bytes(512)).toBe("512 B");
    expect(bytes(1_500_000)).toBe("1.5 MB");
    expect(bytes(286e9)).toBe("286 GB");
  });
  it("ago and duration", () => {
    expect(ago(1000, 1030)).toBe("just now");
    expect(ago(0, 7200)).toBe("2 h ago");
    expect(duration(90061)).toBe("1d 1h");
  });
  it("percent of nothing is 0", () => expect(percent(1, 0)).toBe(0));
});
