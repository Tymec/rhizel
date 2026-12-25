import { describe, expect, it } from "vitest";
import { boundaryOf, MjpegParser } from "../src/cameras/mjpeg.js";
import { picture } from "./cameraHelpers.js";

const [red, green] = await Promise.all([picture("#c22"), picture("#2c2")]);
const pictures = [red, green, red];

describe("the boundary", () => {
  it.each([
    ["multipart/x-mixed-replace; boundary=frame", "frame"],
    ['multipart/x-mixed-replace; boundary="my frame"', "my frame"],
    ["multipart/x-mixed-replace;boundary=--frame", "frame"],
    ["Multipart/X-Mixed-Replace; charset=x; BOUNDARY = frame; a=b", "frame"],
    ["multipart/x-mixed-replace", null],
    ["multipart/x-mixed-replace; boundary=--", null],
    ["image/jpeg; boundary=frame", null],
    [undefined, null],
  ])("%s", (type, boundary) => expect(boundaryOf(type)).toBe(boundary));
});

/** A video as a camera writes it. */
type Shape = { line?: string; eol?: string; length?: boolean; blank?: boolean; before?: string; end?: string };
const video = ({ line = "--frame", eol = "\r\n", length = true, blank = true, before, end = "" }: Shape = {}) =>
  Buffer.concat([
    ...pictures.flatMap((jpeg, i) => [
      Buffer.from(`${i ? (before ?? eol) : ""}${line}${eol}Content-Type: image/jpeg${eol}`),
      Buffer.from(`${length ? `Content-Length: ${jpeg.length}${eol}` : ""}${blank ? eol : ""}`),
      jpeg,
    ]),
    Buffer.from(`${before ?? eol}${line}${end}${eol}`),
  ]);
const read = (bytes: Buffer, size: number, boundary = "frame") => {
  const parser = new MjpegParser(boundary);
  const frames: Buffer[] = [];
  for (let at = 0; at < bytes.length; at += size) frames.push(...parser.push(bytes.subarray(at, at + size)));
  return frames.map((f) => pictures.findIndex((p) => p.equals(f)));
};

describe("cutting a video into pictures", () => {
  it.each([
    ["as the standard has it", {}],
    ["without a length", { length: false }],
    ["with plain line ends", { eol: "\n", length: false }],
    ["without dashes on the line", { line: "frame", length: false }],
    ["with more dashes", { line: "----frame", length: false }],
    ["without a line end before the boundary", { before: "", length: false }],
    ["without the empty line", { blank: false, length: false }],
    ["with an end mark", { end: "--", length: false }],
  ])("%s, however the bytes arrive", (_, shape) => {
    const bytes = video(shape);
    for (const size of [1, 2, 7, 100, bytes.length]) expect([size, read(bytes, size)]).toEqual([size, [0, 1, 0]]);
  });

  it("isn't cut by the boundary's text inside a picture", () => {
    const tricky = Buffer.concat([red.subarray(0, 100), Buffer.from("frame x--frame"), red.subarray(100)]);
    const head = Buffer.from("--frame\r\n\r\n");
    const [out] = new MjpegParser("frame").push(Buffer.concat([head, tricky, Buffer.from("\r\n--frame\r\n")]));
    expect(out!.equals(tricky)).toBe(true);
  });

  it("passes over a part that isn't a JPEG and goes on after a wrong length", () => {
    const text = Buffer.from("--frame\r\nContent-Type: text/plain\r\nContent-Length: 5\r\n\r\nhello\r\n");
    expect(read(Buffer.concat([text, video()]), 50)).toEqual([0, 1, 0]);
    const short = Buffer.concat([Buffer.from("--frame\r\nContent-Length: 20\r\n\r\n"), red, Buffer.from("\r\n")]);
    expect(read(Buffer.concat([short, video()]), 50).slice(1)).toEqual([0, 1, 0]);
  });

  it("refuses a picture past the limit, said or not, and headers without an end", () => {
    const parser = () => new MjpegParser("frame", 1000);
    expect(() => parser().push(Buffer.from("--frame\r\nContent-Length: 1001\r\n\r\n"))).toThrow(/too big/);
    const endless = parser();
    endless.push(Buffer.from("--frame\r\n\r\n"));
    expect(() => {
      for (let i = 0; i < 20; i++) endless.push(Buffer.alloc(100, 1));
    }).toThrow(/too big/);
    expect(() => parser().push(Buffer.from(`--frame\r\nX: ${"a".repeat(9000)}`))).toThrow(/no MJPEG/);
  });
});
