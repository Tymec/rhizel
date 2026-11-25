import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parsePayload } from "../payloads.js";
import { parseTopic } from "../topics.js";

function check(where: string, t: string, payload: Buffer): string | null {
  const parsed = parseTopic(t);
  if (!parsed) return `${where} ${t}: unknown topic`;
  if (!("kind" in parsed)) return null;
  const r = parsePayload(parsed.kind, payload);
  return r.ok ? null : `${where} ${t}: ${r.error}`;
}

function checkFile(file: string): string[] {
  const text = readFileSync(file, "utf8");
  if (file.endsWith(".json")) {
    let f: { topic?: unknown; payload?: unknown };
    try {
      f = JSON.parse(text);
    } catch {
      return [`${file}: not JSON`];
    }
    if (typeof f.topic !== "string") return [`${file}: expected { "topic": "...", "payload": ... }`];
    const raw = typeof f.payload === "string" ? f.payload : JSON.stringify(f.payload);
    const e = check(file, f.topic, Buffer.from(raw));
    return e ? [e] : [];
  }
  // A capture from `mosquitto_sub -v -t 'rhizel/#'`: "<topic> <payload>" per line.
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    if (!line.trim()) return;
    const sp = line.indexOf(" ");
    const t = sp < 0 ? line : line.slice(0, sp);
    const e = check(`${file}:${i + 1}`, t, Buffer.from(sp < 0 ? "" : line.slice(sp + 1)));
    if (e) out.push(e);
  });
  return out;
}

/** Every problem in a file or a folder (recursively: .json, .jsonl, .txt); empty when all is well. */
export function validatePath(path: string): string[] {
  if (statSync(path).isDirectory())
    return readdirSync(path)
      .sort()
      .flatMap((f) => {
        const p = join(path, f);
        return statSync(p).isDirectory() || /\.(json|jsonl|txt)$/.test(f) ? validatePath(p) : [];
      });
  return checkFile(path);
}
