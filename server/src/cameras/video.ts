import type { ServerResponse } from "node:http";
import { CAMERA_MESSAGES } from "@rhizel/shared";
import { HttpError } from "../errors.js";

/** All screens watching any camera together. */
export const MAX_VIEWERS = 20;
/** A viewer that takes nothing for this long is gone without having said so (a phone out of reach). */
const STUCK_MS = 30_000;

const BOUNDARY = "rhizel-frame";
const LINE = `--${BOUNDARY}\r\n`;

/** One picture as it goes to every viewer. The next boundary goes along: some browsers show a picture only then. */
const partOf = (jpeg: Buffer) =>
  Buffer.concat([
    Buffer.from(`Content-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`),
    jpeg,
    Buffer.from(`\r\n${LINE}`),
  ]);

/**
 * One screen that watches. It is sent a picture only when it has taken the one before; meanwhile only the newest is
 * kept for it, so a slow one skips pictures, holds nobody up and never costs more than that.
 */
export class Viewer {
  private next: Buffer | null = null;
  private started = false;
  private busy = false;
  private stuck: NodeJS.Timeout | undefined;
  ended = false;

  constructor(
    private readonly res: ServerResponse,
    private readonly stuckMs = STUCK_MS,
  ) {
    res.on("drain", () => {
      this.busy = false;
      clearTimeout(this.stuck);
      this.flush();
    });
  }

  /** Starts the answer. `mixed`: under a name no browser's network layer takes apart by itself (WebKit's does). */
  start(mixed: boolean) {
    this.res.writeHead(200, {
      "content-type": `multipart/${mixed ? "mixed" : "x-mixed-replace"}; boundary=${BOUNDARY}`,
      // A proxy must pass each picture on at once.
      "cache-control": "private, no-store, no-transform",
      "x-accel-buffering": "no",
      "x-content-type-options": "nosniff",
      // Kept open afterwards, it would hold up a shutdown.
      connection: "close",
    });
    this.res.write(LINE);
    this.started = true;
    this.flush();
  }

  show(part: Buffer) {
    if (this.ended) return;
    this.next = part;
    this.flush();
  }

  private flush() {
    if (!this.started || this.busy || !this.next || this.ended) return;
    const part = this.next;
    this.next = null;
    if (this.res.write(part)) return;
    this.busy = true;
    this.stuck = setTimeout(() => this.end(), this.stuckMs);
  }

  end() {
    if (this.ended) return;
    this.ended = true;
    this.next = null;
    clearTimeout(this.stuck);
    if (!this.started) return;
    // What a viewer hasn't taken yet would hold the connection open.
    if (this.busy) this.res.destroy();
    else this.res.end();
  }
}

/** Plays until the signal stops it; only ever rejects (playVideo). */
type Play = (signal: AbortSignal, onFrame: (jpeg: Buffer) => void) => Promise<never>;

type Stream = {
  id: string;
  key: string;
  viewers: Set<Viewer>;
  stop: AbortController;
  last: { jpeg: Buffer; part: Buffer } | null;
  /** Settles with the first picture, or with why there is none. */
  first: Promise<void>;
};

/**
 * Live video: one connection to a camera for everyone who watches it, opened by the first and closed with the last.
 * Holds the newest picture only, and stores nothing.
 */
export class LiveVideo {
  /** By `key`: which camera, address and login. */
  private readonly streams = new Map<string, Stream>();
  private closed = false;

  /** Adds a viewer; resolves once there is a picture for it, rejects with why there is none. */
  async watch(id: string, key: string, play: Play, viewer: Viewer): Promise<void> {
    if (this.closed) throw new HttpError(503, "internal", "Rhizel is restarting");
    const watching = [...this.streams.values()].reduce((n, s) => n + s.viewers.size, 0);
    if (watching >= MAX_VIEWERS) throw new HttpError(503, "busy", CAMERA_MESSAGES.liveFull);
    const stream = this.streams.get(key) ?? this.open(id, key, play);
    stream.viewers.add(viewer);
    if (stream.last) viewer.show(stream.last.part);
    await stream.first;
  }

  private open(id: string, key: string, play: Play): Stream {
    const stop = new AbortController();
    const stream: Stream = { id, key, viewers: new Set(), stop, last: null, first: Promise.resolve() };
    stream.first = new Promise((resolve, reject) => {
      play(stop.signal, (jpeg) => {
        stream.last = { jpeg, part: partOf(jpeg) };
        for (const viewer of stream.viewers) viewer.show(stream.last.part);
        resolve();
      }).catch((err: unknown) => {
        reject(err);
        this.close(stream);
      });
    });
    // Everyone may have left before it settles.
    stream.first.catch(() => undefined);
    this.streams.set(key, stream);
    return stream;
  }

  private close(stream: Stream) {
    if (this.streams.get(stream.key) === stream) this.streams.delete(stream.key);
    stream.stop.abort();
    for (const viewer of stream.viewers) viewer.end();
    stream.viewers.clear();
  }

  leave(viewer: Viewer) {
    viewer.end();
    for (const stream of this.streams.values())
      if (stream.viewers.delete(viewer) && !stream.viewers.size) this.close(stream);
  }

  /** The newest picture of a video that plays now. */
  newest(key: string): Buffer | null {
    return this.streams.get(key)?.last?.jpeg ?? null;
  }

  /** Ends a camera's video, unless it is the one of `except`. */
  end(id: string, except?: string | null) {
    for (const stream of [...this.streams.values()]) if (stream.id === id && stream.key !== except) this.close(stream);
  }

  /** Ends every video for good: one asked for during a shutdown would hold it up. */
  endAll() {
    this.closed = true;
    for (const stream of [...this.streams.values()]) this.close(stream);
  }
}
