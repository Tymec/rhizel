import { apiFetch } from "../../api/client";

/** The server gives up on a camera sooner than this. */
const START_MS = 30_000;
/** Between two pictures; the server ends a stalled camera's video sooner, so this is a lost connection. */
const STALL_MS = 15_000;
const MAX_FRAME = 8 * 1024 * 1024;
const MAX_HEADER = 1024;

async function within<T>(ms: number, wait: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The video stopped")), ms);
  });
  try {
    return await Promise.race([wait, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Takes the server's video apart: each picture comes after a few header lines with its length. */
export class VideoParser {
  private chunks: Uint8Array[] = [];
  private size = 0;
  /** The bytes to wait for, so a large picture isn't put together again with every chunk. */
  private need = 1;
  /** Where the picture starts and ends, once its header is in. */
  private part: { start: number; end: number } | null = null;

  constructor(private readonly onFrame: (jpeg: Blob) => void) {}

  push(chunk: Uint8Array) {
    this.chunks.push(chunk);
    this.size += chunk.length;
    while (this.size >= this.need) {
      const all = this.join();
      this.part ??= this.header(all);
      if (!this.part) {
        this.need = this.size + 1;
        return;
      }
      const { start, end } = this.part;
      if (this.size < end) {
        this.need = end;
        return;
      }
      this.onFrame(new Blob([all.slice(start, end)], { type: "image/jpeg" }));
      const rest = all.slice(end);
      this.chunks = [rest];
      this.size = rest.length;
      this.part = null;
      this.need = 1;
    }
  }

  private join(): Uint8Array {
    if (this.chunks.length === 1) return this.chunks[0]!;
    const all = new Uint8Array(this.size);
    let at = 0;
    for (const c of this.chunks) {
      all.set(c, at);
      at += c.length;
    }
    this.chunks = [all];
    return all;
  }

  private header(all: Uint8Array) {
    const text = new TextDecoder("latin1").decode(all.subarray(0, MAX_HEADER));
    const end = text.indexOf("\r\n\r\n");
    if (end < 0) {
      if (all.length >= MAX_HEADER) throw new Error("Not a video");
      return null;
    }
    const length = Number(/^content-length: *(\d+)\r?$/im.exec(text.slice(0, end))?.[1]);
    if (!(length > 0 && length <= MAX_FRAME)) throw new Error("Not a video");
    return { start: end + 4, end: end + 4 + length };
  }
}

/**
 * Plays a camera's live video until the signal stops it or it ends. Read here instead of by an `<img>`: that one
 * doesn't tell when a video breaks off, and some browsers keep its connection after it left the page.
 */
export async function playLive(id: string, signal: AbortSignal, onFrame: (jpeg: Blob) => void): Promise<void> {
  const ask = new AbortController();
  const stop = () => ask.abort();
  if (signal.aborted) return;
  signal.addEventListener("abort", stop);
  try {
    const res = await within(
      START_MS,
      apiFetch<Response>(`/api/equipment/${id}/camera/stream`, { as: "stream", signal: ask.signal }),
    );
    const reader = res.body!.getReader();
    const parser = new VideoParser(onFrame);
    for (;;) {
      const { done, value } = await within(STALL_MS, reader.read());
      if (done) return;
      parser.push(value);
    }
  } finally {
    signal.removeEventListener("abort", stop);
    // Closes the connection however it ended.
    stop();
  }
}
