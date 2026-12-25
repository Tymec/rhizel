import type { Photo } from "@rhizel/shared";

export type Tool = "heading" | "bold" | "list" | "if";
type Edit = { text: string; start: number; end: number };

/** What a toolbar button does to the text around the selection, and where the cursor goes. */
export function applyTool(tool: Tool, text: string, from: number, to: number): Edit {
  if (tool === "bold") {
    const marked = `**${text.slice(from, to)}**`;
    return { text: text.slice(0, from) + marked + text.slice(to), start: from + 2, end: to + 2 };
  }
  const lineStart = text.lastIndexOf("\n", from - 1) + 1;
  if (tool === "if") {
    // Its own line; the cursor waits after "If " for the condition.
    const found = text.indexOf("\n", to);
    const lineEnd = found < 0 ? text.length : found;
    const empty = !text.slice(lineStart, lineEnd).trim();
    const at = empty ? lineStart : lineEnd;
    const before = text.slice(0, at) + (empty ? "" : "\n");
    const caret = before.length + 3;
    return { text: `${before}If  → ${text.slice(empty ? lineEnd : at)}`, start: caret, end: caret };
  }
  const mark = tool === "heading" ? "## " : "- ";
  const lines = text.slice(lineStart, to).split("\n");
  const marked = lines.map((l) => (l.startsWith(mark) ? l : mark + l)).join("\n");
  const end = to + marked.length - (to - lineStart);
  return { text: text.slice(0, lineStart) + marked + text.slice(to), start: end, end };
}

/** The photo on its own line, after the line the cursor is in. */
export function withPhoto(text: string, at: number, photo: Photo): Edit {
  const caption = (photo.caption ?? "").replace(/[[\]\r\n]+/g, " ").trim();
  const found = text.indexOf("\n", at);
  const cut = found < 0 ? text.length : found;
  const before = text.slice(0, cut).replace(/\n+$/, "");
  const head = `${before}${before ? "\n\n" : ""}![${caption}](photo:${photo.id})`;
  const rest = text.slice(cut).replace(/^\n+/, "");
  return { text: `${head}\n${rest && `\n${rest}`}`, start: head.length + 1, end: head.length + 1 };
}
