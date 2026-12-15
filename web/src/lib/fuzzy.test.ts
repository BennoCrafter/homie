import { describe, expect, it } from "vitest";
import { fuzzy, rank } from "./fuzzy";

describe("fuzzy", () => {
  it("prefers prefixes, then substrings, then letters in order", () => {
    expect(fuzzy("jel", "jellyfin")).toBeGreaterThan(fuzzy("fin", "jellyfin"));
    expect(fuzzy("fin", "jellyfin")).toBeGreaterThan(fuzzy("jfn", "jellyfin"));
    expect(fuzzy("jfn", "jellyfin")).toBeGreaterThan(0);
    expect(fuzzy("xyz", "jellyfin")).toBe(0);
  });
  it("ranks", () => {
    expect(rank("pe", ["jellyfin", "magpie", "paperless"], (s) => s)).toEqual(["paperless", "magpie"]);
  });
});
