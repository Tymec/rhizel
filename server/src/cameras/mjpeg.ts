import { CameraError } from "./error.js";

/** One picture of a video. Far above what a camera sends; only bounds the memory. */
export const MAX_FRAME_BYTES = 5 * 1024 * 1024;
/** A part's own headers. */
const MAX_HEAD_BYTES = 8 * 1024;
const LF = 0x0a;
const DASH = 0x2d;
const END_OF_JPEG = Buffer.from([0xff, 0xd9]);

/** The boundary a video's Content-Type names, without quotes or the dashes some cameras write into it; else null. */
export function boundaryOf(contentType: string | undefined): string | null {
  if (!/^\s*multipart\//i.test(contentType ?? "")) return null;
  const found = /;\s*boundary\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(contentType!);
  return (found?.[1] ?? found?.[2] ?? "").trim().replace(/^-+/, "") || null;
}

const isJpeg = (b: Buffer) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/**
 * Cuts an MJPEG video (multipart/x-mixed-replace) into its JPEG pictures, whatever way the bytes arrive. Cameras are
 * loose with the format: the line between two pictures is learned from the first one, a part may have no length or no
 * headers at all, and a part that isn't a JPEG is passed over. Holds one picture at most.
 */
export class MjpegParser {
  private buf = Buffer.alloc(64 * 1024);
  private start = 0;
  private end = 0;
  private state: "line" | "head" | "body" = "line";
  /** Of the part being read; null when it didn't say. */
  private length: number | null = null;
  /** The line between parts as this camera writes it. */
  private delimiter: Buffer | null = null;
  /** Where to go on looking for that line in a part without a length. */
  private searched = 0;

  constructor(
    private readonly boundary: string,
    private readonly maxFrame = MAX_FRAME_BYTES,
  ) {}

  /** The pictures these bytes complete. */
  push(chunk: Buffer): Buffer[] {
    this.append(chunk);
    const frames: Buffer[] = [];
    while (this.step(frames));
    return frames;
  }

  private append(chunk: Buffer) {
    if (this.end + chunk.length > this.buf.length) {
      const held = this.end - this.start;
      // Moves what is held to the front, into a bigger buffer when it needs one.
      const to = held + chunk.length > this.buf.length ? Buffer.alloc((held + chunk.length) * 2) : this.buf;
      this.buf.copy(to, 0, this.start, this.end);
      this.buf = to;
      this.start = 0;
      this.end = held;
    }
    chunk.copy(this.buf, this.end);
    this.end += chunk.length;
  }

  private get held(): Buffer {
    return this.buf.subarray(this.start, this.end);
  }

  /** One move forward; false when it needs more bytes. */
  private step(frames: Buffer[]): boolean {
    if (this.state === "line") return this.findLine();
    if (this.state === "head") return this.readHead();
    return this.readBody(frames);
  }

  /** Reads up to and including the next line that is the boundary; what comes before it means nothing. */
  private findLine(): boolean {
    const held = this.held;
    const at = held.indexOf(LF);
    if (at < 0) {
      // Not a line of text at all: nothing of it is needed.
      if (held.length > MAX_HEAD_BYTES) this.start = this.end - MAX_HEAD_BYTES;
      return false;
    }
    const line = held.toString("latin1", 0, at).trim();
    this.start += at + 1;
    if (line.replace(/^-+/, "") !== this.boundary) return true;
    this.delimiter ??= Buffer.from(line, "latin1");
    this.length = null;
    this.state = "head";
    return true;
  }

  private readHead(): boolean {
    const held = this.held;
    // Some cameras send the picture right after the headers, without the empty line.
    if (held[0] === 0xff) {
      this.toBody();
      return true;
    }
    const at = held.indexOf(LF);
    if (at < 0 || at > MAX_HEAD_BYTES) {
      if (held.length > MAX_HEAD_BYTES) throw new CameraError("not_a_video");
      return false;
    }
    const line = held.toString("latin1", 0, at).trim();
    this.start += at + 1;
    if (!line) this.toBody();
    const length = /^content-length\s*:\s*(\d+)$/i.exec(line)?.[1];
    if (length) this.length = Number(length);
    return true;
  }

  private toBody() {
    if (this.length !== null && this.length > this.maxFrame) throw new CameraError("bad_image");
    this.state = "body";
    this.searched = 0;
  }

  private readBody(frames: Buffer[]): boolean {
    const held = this.held;
    if (this.length) {
      if (held.length < this.length) return false;
      this.take(frames, held.subarray(0, this.length), this.length);
      return true;
    }
    const line = this.delimiter!;
    for (;;) {
      const at = held.indexOf(line, this.searched);
      if (at < 0) {
        if (held.length > this.maxFrame) throw new CameraError("bad_image");
        this.searched = Math.max(0, held.length - line.length + 1);
        return false;
      }
      // Only on a new line or right after a JPEG: a short boundary can turn up inside a picture.
      let from = at;
      while (from > 0 && held[from - 1] === DASH) from--;
      if (from === 0 || held[from - 1] === LF || held.subarray(0, from).subarray(-2).equals(END_OF_JPEG)) {
        this.take(frames, held.subarray(0, from), from);
        return true;
      }
      this.searched = at + 1;
    }
  }

  private take(frames: Buffer[], body: Buffer, used: number) {
    if (isJpeg(body)) {
      // Up to its own end: padding after it is no part of the picture.
      const end = body.lastIndexOf(END_OF_JPEG);
      frames.push(Buffer.from(end > 0 ? body.subarray(0, end + 2) : body));
    }
    this.start += used;
    this.state = "line";
  }
}
