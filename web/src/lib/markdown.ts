// A small Markdown renderer for chat answers: code blocks, inline code, headings, lists, bold, italic and http(s)
// links. Everything is escaped first and only these tags are added, so no HTML from the text gets through.
// Tables (| a | b | with a |---| line) too. shortcut: no nested lists; use a real library if answers need them.

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function markdown(text: string): string {
  const kept: string[] = []; // code, rendered on its own so the other rules don't touch it
  const keep = (html: string) => `\u0000${kept.push(html) - 1}\u0000`;
  const restore = (html: string) => html.replace(/\u0000(\d+)\u0000/g, (_, index) => kept[Number(index)]);
  text = String(text ?? "").replace(/```[^\n]*\n?([\s\S]*?)(?:```|$)/g, (_, code: string) => `\n${keep(`<pre><code>${escapeHtml(code.replace(/\n$/, ""))}</code></pre>`)}\n`);

  const inline = (line: string) =>
    escapeHtml(line.replace(/`([^`\n]+)`/g, (_, code: string) => keep(`<code>${escapeHtml(code)}</code>`)))
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

  let html = "";
  let list: string | null = null; // "ul" or "ol" while inside one
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) html += `<p>${paragraph.join("<br>")}</p>`;
    paragraph = [];
    if (list) html += `</${list}>`;
    list = null;
  };
  const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim()));
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let match: RegExpMatchArray | null;
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? "")) {
      flush();
      html += `<table><thead><tr>${cells(line).map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>`;
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) html += `<tr>${cells(lines[i++]).map((c) => `<td>${c}</td>`).join("")}</tr>`;
      i--;
      html += "</tbody></table>";
      continue;
    }
    if ((match = line.match(/^\u0000\d+\u0000$/))) {
      flush();
      html += line;
    } else if ((match = line.match(/^(#{1,6})\s+(.*)/))) {
      flush();
      const level = Math.min(match[1].length + 2, 6); // # is a section of an answer, not a page title
      html += `<h${level}>${inline(match[2])}</h${level}>`;
    } else if ((match = line.match(/^\s*([-*+]|\d+[.)])\s+(.*)/))) {
      const kind = /\d/.test(match[1]) ? "ol" : "ul";
      if (paragraph.length || list !== kind) flush();
      if (!list) html += `<${kind}>`;
      list = kind;
      html += `<li>${inline(match[2])}</li>`;
    } else if (!line.trim()) {
      flush();
    } else {
      if (list) flush();
      paragraph.push(inline(line));
    }
  }
  flush();
  return restore(html);
}
