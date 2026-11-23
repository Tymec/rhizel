import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type FakeRequest = { method: string; path: string; headers: Record<string, string>; body: string };
export type Fake = {
  url: string;
  requests: FakeRequest[];
  reply(status: number, path?: string): void;
  /** Decide the status from the request (e.g. its body); undefined falls back to reply(). null clears it. */
  answer(fn: ((r: FakeRequest) => number | undefined) | null): void;
  close(): Promise<void>;
};

/** A local HTTP server that records every request and answers 204 (or a status set per path). */
export async function startFake(): Promise<Fake> {
  const requests: FakeRequest[] = [];
  let status = 204;
  const byPath = new Map<string, number>();
  let decide: ((r: FakeRequest) => number | undefined) | null = null;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const path = req.url ?? "/";
      const r: FakeRequest = { method: req.method ?? "GET", path, headers: req.headers as Record<string, string>, body: Buffer.concat(chunks).toString("utf8") };
      requests.push(r);
      res.statusCode = decide?.(r) ?? byPath.get(path) ?? status;
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    reply: (s, path) => {
      if (path) byPath.set(path, s);
      else {
        status = s;
        byPath.clear();
      }
    },
    answer: (fn) => (decide = fn),
    close: () => new Promise((r) => server.close(() => r())),
  };
}
