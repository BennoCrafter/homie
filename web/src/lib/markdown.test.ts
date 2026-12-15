import { describe, expect, it } from "vitest";
import { markdown } from "./markdown";

describe("markdown", () => {
  it("escapes HTML and keeps code as written", () => {
    expect(markdown("<img src=x onerror=alert(1)>")).not.toContain("<img");
    expect(markdown("```\n<b>x</b>\n```")).toContain("&#60;b&#62;");
  });
  it("lists, bold, links", () => {
    const html = markdown("- **a**\n- [b](https://x.dev)");
    expect(html).toContain("<ul><li><strong>a</strong></li>");
    expect(html).toContain('href="https://x.dev"');
  });
});
