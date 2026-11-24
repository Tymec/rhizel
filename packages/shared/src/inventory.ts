import { isMap, isNode, isSeq, LineCounter, parseDocument } from "yaml";
import type { PlantInput } from "./plants.js";

/** The build template's plant inventory columns (build-template §5), as written in the file. */
export const INVENTORY_COLUMNS = ["name", "species", "cultivar", "origin", "where", "stage", "since", "notes"] as const;
export type InventoryColumn = (typeof INVENTORY_COLUMNS)[number];
export type InventoryRow = { line: number } & Record<InventoryColumn, string>;
export type InventoryParse = {
  format: "csv" | "yaml" | "markdown";
  rows: InventoryRow[];
  errors: { line: number; message: string }[];
};
/** POST /api/plants/import/preview: one parsed row resolved against the database. */
export type ImportPreviewRow = {
  line: number;
  input: InventoryRow;
  plant: PlantInput | null;
  errors: string[];
  warnings: string[];
};
export type ImportPreview = {
  format: InventoryParse["format"];
  errors: InventoryParse["errors"];
  rows: ImportPreviewRow[];
};

const REQUIRED: InventoryColumn[] = ["name", "species"];

function toRow(line: number, get: (col: InventoryColumn) => unknown): InventoryRow {
  const row = { line } as InventoryRow;
  for (const col of INVENTORY_COLUMNS) {
    const v = get(col);
    row[col] = v === undefined || v === null ? "" : String(v).trim();
  }
  return row;
}
const isBlank = (r: InventoryRow) => INVENTORY_COLUMNS.every((c) => r[c] === "");

/** Maps header cells to columns; reports required ones that are missing. */
function headerIndex(cells: string[], line: number, errors: InventoryParse["errors"]): Map<InventoryColumn, number> {
  const idx = new Map<InventoryColumn, number>();
  cells.forEach((c, i) => {
    const key = c.trim().toLowerCase() as InventoryColumn;
    if ((INVENTORY_COLUMNS as readonly string[]).includes(key) && !idx.has(key)) idx.set(key, i);
  });
  const missing = REQUIRED.filter((c) => !idx.has(c));
  if (missing.length) errors.push({ line, message: `Missing column: ${missing.join(", ")}` });
  return idx;
}

// ------------------------------------------------------------------------------------ markdown

function parseMarkdown(lines: string[]): InventoryParse {
  const rows: InventoryRow[] = [];
  const errors: InventoryParse["errors"] = [];
  let header: Map<InventoryColumn, number> | null = null;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!.trim();
    if (!text.startsWith("|")) {
      if (header) break; // the table ended
      continue;
    }
    const cells = text
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());
    if (!header) {
      header = headerIndex(cells, i + 1, errors);
      continue;
    }
    if (cells.every((c) => /^:?-+:?$/.test(c) || c === "")) continue; // |---|
    const filled = cells.filter((c) => c !== "");
    if (filled.length > 0 && filled.every((c) => /^\*[^*].*\*$/.test(c))) continue; // *example* row
    const row = toRow(i + 1, (col) => (header!.has(col) ? cells[header!.get(col)!] : ""));
    if (!isBlank(row)) rows.push(row);
  }
  if (!header) errors.push({ line: 1, message: "No table found" });
  return { format: "markdown", rows, errors };
}

// ------------------------------------------------------------------------------------ csv

/** RFC 4180-ish: quoted cells may hold the delimiter, newlines and "" for a quote. */
function csvRecords(text: string, delim: string): { line: number; cells: string[] }[] {
  const out: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let start = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else {
        if (ch === "\n") line++;
        cell += ch;
      }
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delim) {
      cells.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      cells.push(cell);
      out.push({ line: start, cells });
      cells = [];
      cell = "";
      line++;
      start = line;
    } else cell += ch;
  }
  if (cell !== "" || cells.length) {
    cells.push(cell);
    out.push({ line: start, cells });
  }
  return out;
}

function parseCsv(text: string): InventoryParse {
  const errors: InventoryParse["errors"] = [];
  const firstLine = text.split(/\r?\n/).find((l) => l.trim() !== "") ?? "";
  const delim = [",", ";", "\t"].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const records = csvRecords(text, delim).filter((r) => r.cells.some((c) => c.trim() !== ""));
  if (records.length === 0) return { format: "csv", rows: [], errors: [{ line: 1, message: "The file is empty" }] };
  const [head, ...body] = records;
  const idx = headerIndex(head!.cells, head!.line, errors);
  const rows = body.map((r) => toRow(r.line, (col) => (idx.has(col) ? r.cells[idx.get(col)!] : "")));
  return { format: "csv", rows, errors };
}

// ------------------------------------------------------------------------------------ yaml

function parseYaml(text: string): InventoryParse {
  const errors: InventoryParse["errors"] = [];
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, prettyErrors: false });
  if (doc.errors.length) {
    const e = doc.errors[0]!;
    return {
      format: "yaml",
      rows: [],
      errors: [{ line: lineCounter.linePos(e.pos[0]).line, message: e.message.split("\n")[0]! }],
    };
  }
  const root = doc.contents;
  const list: unknown = isMap(root) ? root.get("plants", true) : root;
  if (!isSeq(list)) return { format: "yaml", rows: [], errors: [{ line: 1, message: "Expected a list of plants" }] };

  const rows: InventoryRow[] = [];
  for (const item of list.items) {
    const line = isNode(item) && item.range ? lineCounter.linePos(item.range[0]).line : 1;
    if (!isMap(item)) {
      errors.push({ line, message: "Each plant needs name: and species:" });
      continue;
    }
    const obj = new Map<string, unknown>();
    for (const pair of item.items)
      obj.set(
        String((pair.key as { value?: unknown })?.value ?? pair.key).toLowerCase(),
        (pair.value as { value?: unknown } | null)?.value,
      );
    rows.push(toRow(line, (col) => obj.get(col)));
  }
  return { format: "yaml", rows, errors };
}

/** CSV, YAML or the build template's markdown table → inventory rows (missing cells are ""). */
export function parseInventory(text: string): InventoryParse {
  const lines = text.split(/\r?\n/);
  if (lines.some((l) => l.trim().startsWith("|"))) return parseMarkdown(lines);
  const first = lines.find((l) => l.trim() !== "" && !l.trim().startsWith("#"))?.trim() ?? "";
  if (first.startsWith("-") || first.startsWith("plants:")) return parseYaml(text);
  return parseCsv(text);
}
