import sharp from "sharp";
import { HttpError } from "../errors.js";

export const FEEDBACK_IMAGE_MESSAGES = {
  notPng: "That isn't a PNG screenshot",
  unreadable: "That screenshot couldn't be read",
  tooBig: "Screenshots can be at most 15 MB",
  tooLarge: "That screenshot is too large",
} as const;

/** Most pixels a screenshot may have (a 5120x2880 screen is 14.7 MP): a small PNG can still decode huge. */
const FEEDBACK_MAX_PIXELS = 50_000_000;

const THUMB_PX = 320;
const ASSISTANT_PX = 1600;

let queue: Promise<unknown> = Promise.resolve();
/**
 * Runs `fn` after every earlier feedback image call has settled: one screenshot at a time. Photos have their own
 * queue (photos/process.ts), so a photo and a screenshot can still be decoded at once; kept apart so this folder
 * stays removable.
 */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const notPng = () => new HttpError(400, "invalid_input", FEEDBACK_IMAGE_MESSAGES.notPng);

/** Accepts only a PNG; re-encodes it (no metadata kept) and makes a WebP thumbnail. */
export function processScreenshot(
  bytes: Buffer,
): Promise<{ png: Buffer; thumb: Buffer; width: number; height: number }> {
  return serial(async () => {
    if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw notPng();
    try {
      const { data: png, info } = await sharp(bytes, { limitInputPixels: FEEDBACK_MAX_PIXELS })
        .png()
        .toBuffer({ resolveWithObject: true });
      const thumb = await sharp(png)
        .resize({ width: THUMB_PX, height: THUMB_PX, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 75 })
        .toBuffer();
      return { png, thumb, width: info.width, height: info.height };
    } catch (err) {
      const tooLarge = /pixel limit/i.test((err as Error).message ?? "");
      throw new HttpError(
        400,
        "invalid_input",
        tooLarge ? FEEDBACK_IMAGE_MESSAGES.tooLarge : FEEDBACK_IMAGE_MESSAGES.unreadable,
      );
    }
  });
}

/** A smaller PNG for an assistant to look at: long side at most 1600 px. */
export function scaledForAssistant(png: Buffer): Promise<Buffer> {
  return serial(() =>
    sharp(png)
      .resize({ width: ASSISTANT_PX, height: ASSISTANT_PX, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer(),
  );
}
