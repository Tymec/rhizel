export type IfLine = { when: string; answer: string };
export type GuidePart = { type: "text"; text: string } | { type: "if"; lines: IfLine[] };

// "If …" with an arrow and something after it, not indented (an indented one belongs to a list or a code block).
const IF_LINE = /^(If\b.*?)\s*(?:→|->)\s*(\S.*)$/;
const FENCE = /^\s{0,3}(```|~~~)/;

/** Splits a guide's Markdown into ordinary text and the runs of "If … → …" lines drawn as a block. */
export function splitIfBlocks(body: string): GuidePart[] {
  const parts: GuidePart[] = [];
  let text: string[] = [];
  let ifs: IfLine[] = [];
  let fence: string | null = null;
  const endText = () => {
    if (text.join("").trim()) parts.push({ type: "text", text: text.join("\n") });
    text = [];
  };
  const endIfs = () => {
    if (ifs.length) parts.push({ type: "if", lines: ifs });
    ifs = [];
  };
  for (const line of body.split(/\r?\n/)) {
    const mark = FENCE.exec(line)?.[1] ?? null;
    const found = fence === null && !mark ? IF_LINE.exec(line) : null;
    if (mark) fence = fence === null ? mark : fence === mark ? null : fence;
    if (found) {
      endText();
      ifs.push({ when: found[1]!, answer: found[2]! });
    } else {
      endIfs();
      text.push(line);
    }
  }
  endText();
  endIfs();
  return parts;
}
