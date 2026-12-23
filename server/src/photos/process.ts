import { PHOTO_LIMITS } from "@rhizel/shared";
import exifReader from "exif-reader";
import heicConvert from "heic-convert";
import sharp, { type Metadata } from "sharp";
import { HttpError } from "../errors.js";

// The server has 512 MB: one libvips thread, no cache, one photo at a time.
sharp.concurrency(1);
sharp.cache(false);

export const PHOTO_MESSAGES = {
  unreadable: "That file isn't a photo we can read",
  tooBig: `Photos can be at most ${PHOTO_LIMITS.maxBytes / 1024 / 1024} MB`,
} as const;

const unreadable = () => new HttpError(400, "invalid_input", PHOTO_MESSAGES.unreadable);

export type ProcessedImage = { full: Buffer; thumb: Buffer; width: number; height: number; taken_at: Date | null };

let queue: Promise<unknown> = Promise.resolve();
/** Runs `fn` after every earlier call has settled: one picture is decoded at a time (camera pictures too). */
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

/** EXIF DateTimeOriginal, shifted by OffsetTimeOriginal when the camera wrote one (else read as UTC). */
function exifTakenAt(exif: Buffer | undefined): Date | null {
  if (!exif) return null;
  try {
    const photo = exifReader(exif).Photo;
    const date = photo?.DateTimeOriginal;
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
    const offset = /^([+-])(\d{2}):(\d{2})$/.exec(String(photo?.OffsetTimeOriginal ?? ""));
    if (!offset) return date;
    const minutes = (Number(offset[2]) * 60 + Number(offset[3])) * (offset[1] === "-" ? -1 : 1);
    return new Date(date.getTime() - minutes * 60_000);
  } catch {
    return null;
  }
}

/**
 * Decode (HEIC/HEIF through heic-convert, since sharp's prebuilt libvips can't decode HEVC), rotate from
 * EXIF, shrink to PHOTO_LIMITS without enlarging, and re-encode as JPEG. No metadata is copied, so EXIF
 * and GPS never reach disk.
 */
export function processImage(input: Buffer): Promise<ProcessedImage> {
  return serial(async () => {
    let meta: Metadata;
    try {
      meta = await sharp(input).metadata();
    } catch {
      throw unreadable();
    }
    const taken_at = exifTakenAt(meta.exif);

    let source = input;
    if (meta.format === "heif" && meta.compression !== "av1") {
      try {
        source = Buffer.from(await heicConvert({ buffer: input, format: "JPEG", quality: 0.92 }));
      } catch {
        throw unreadable();
      }
    }

    try {
      const { data: full, info } = await sharp(source)
        .rotate()
        .resize({ width: PHOTO_LIMITS.fullPx, height: PHOTO_LIMITS.fullPx, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 82, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });
      const thumb = await sharp(full)
        .resize({ width: PHOTO_LIMITS.thumbPx, height: PHOTO_LIMITS.thumbPx, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 75, mozjpeg: true })
        .toBuffer();
      return { full, thumb, width: info.width, height: info.height, taken_at };
    } catch {
      throw unreadable();
    }
  });
}
