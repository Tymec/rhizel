import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { type CameraNet, isHomeAddress } from "../src/cameras/address.js";

/** A small JPEG of one colour, with metadata in it (to see that it doesn't come out again). */
export const picture = (color = "#3a7", format: "jpeg" | "png" | "webp" | "gif" = "jpeg") =>
  sharp({ create: { width: 64, height: 48, channels: 3, background: color } })
    .toFormat(format)
    .withExif({ IFD0: { Copyright: "camera-owner-name" } })
    .toBuffer();

type Handler = (req: IncomingMessage, res: ServerResponse) => unknown;

/** A camera on this computer. `handle` decides each answer; `asked` keeps every request's path and login. */
export async function fakeCamera() {
  const good = await picture();
  const jpeg: Handler = (_req, res) => res.writeHead(200, { "content-type": "image/jpeg" }).end(good);
  const cam = {
    jpeg,
    handle: jpeg,
    asked: [] as { url: string; authorization: string | undefined; host: string | undefined }[],
    origin: "",
    port: 0,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
  const server = http.createServer((req, res) => {
    cam.asked.push({ url: req.url!, authorization: req.headers.authorization, host: req.headers.host });
    cam.handle(req, res);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  cam.port = (server.address() as AddressInfo).port;
  cam.origin = `http://127.0.0.1:${cam.port}`;
  return cam;
}
export type FakeCamera = Awaited<ReturnType<typeof fakeCamera>>;

/** The real rules, plus this computer; names come from `names`, or don't exist. */
export const testNet = (names: Record<string, string[]> = {}): CameraNet => ({
  allowed: (ip) => ip === "127.0.0.1" || isHomeAddress(ip),
  async lookup(host) {
    const found = names[host];
    if (!found) throw Object.assign(new Error(`ENOTFOUND ${host}`), { code: "ENOTFOUND" });
    return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  },
});
