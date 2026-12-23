import sharp from "sharp";
import { serial } from "../photos/process.js";
import { CameraError } from "./error.js";

const MAX_PIXELS = 40_000_000;
const MAX_SIDE = 1920;

/** The still formats cameras send, by their first bytes. Never SVG or anything else libvips could open. */
function isStill(b: Buffer): boolean {
  const ascii = (from: number, to: number) => b.toString("latin1", from, to);
  return (
    (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ||
    ascii(0, 8) === "\x89PNG\r\n\x1a\n" ||
    (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") ||
    /^GIF8[79]a$/.test(ascii(0, 6))
  );
}

/**
 * Decodes what a camera sent and hands out a new JPEG, turned upright and shrunk to a screen's size: never the
 * camera's own bytes, and without its metadata.
 */
export async function toPicture(bytes: Buffer): Promise<Buffer> {
  if (!isStill(bytes))
    // A page sent without a content type, or as a picture.
    throw new CameraError(/^\s*[<{[]/.test(bytes.toString("latin1", 0, 200)) ? "not_a_picture" : "bad_image");
  return serial(async () => {
    try {
      return await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" })
        .rotate()
        .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 80 })
        .timeout({ seconds: 10 })
        .toBuffer();
    } catch {
      throw new CameraError("bad_image");
    }
  });
}
