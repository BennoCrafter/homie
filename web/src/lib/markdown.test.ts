import { describe, expect, it } from "vitest";
import { markdown } from "./markdown";

describe("markdown", () => {
  it("escapes HTML and keeps code as written", () => {
    expect(markdown("<img src=x onerror=alert(1)>")).not.toContain("<img");
    expect(markdown("```\n<b>x</b>\n```")).toContain("&#60;b&#62;");
  });
  it("tables", () => {
    const html = markdown("Stacks:\n\n| Stack | Up |\n|---|---|\n| **jellyfin** | 1/1 |\n| paperless | 3/3 |\n\nDone.");
    expect(html).toContain("<table><thead><tr><th>Stack</th><th>Up</th></tr></thead><tbody>");
    expect(html).toContain("<tr><td><strong>jellyfin</strong></td><td>1/1</td></tr>");
    expect(html).toContain("<p>Done.</p>");
  });
  it("lists, bold, links", () => {
    const html = markdown("- **a**\n- [b](https://x.dev)");
    expect(html).toContain("<ul><li><strong>a</strong></li>");
    expect(html).toContain('href="https://x.dev"');
  });
});
