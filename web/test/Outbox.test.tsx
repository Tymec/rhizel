import { onlineManager, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearOutbox, enqueue, list, type NewEntry, update } from "../src/offline/outbox";
import { flush, needsLogin, resumeAfterLogin } from "../src/offline/sender";

const qc = new QueryClient();
let n = 0;
const entry = (over: Partial<NewEntry> = {}): NewEntry => ({
  id: crypto.randomUUID(),
  method: "POST",
  path: "/api/readings",
  body: { scope_type: "system", scope_id: "s", ph: 6 + n++ / 10 },
  at: "2026-11-25T14:31:00.000Z",
  label: "Reading · DWC",
  ...over,
});
type Call = { url: string; key: string | null; body: unknown };
function server(answer: (c: Call, i: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const h = new Headers(init.headers);
      const c = {
        url,
        key: h.get("idempotency-key"),
        body: typeof init.body === "string" ? JSON.parse(init.body) : init.body,
      };
      calls.push(c);
      return answer(c, calls.length - 1);
    }),
  );
  return calls;
}
const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

beforeEach(async () => {
  await clearOutbox();
  onlineManager.setOnline(true);
});
afterEach(() => vi.unstubAllGlobals());

describe("outbox", () => {
  it("sends in the order things were done, each with its key, then forgets them", async () => {
    const a = await enqueue(entry());
    const b = await enqueue(entry({ path: "/api/maintenance", body: { kind: "top_up" } }));
    const calls = server(() => json(201, { id: "x" }));
    await flush(qc);
    expect(calls.map((c) => [c.url, c.key])).toEqual([
      ["/api/readings", a.id],
      ["/api/maintenance", b.id],
    ]);
    expect(await list()).toEqual([]);
  });

  it("no connection: nothing is lost and it counts as offline", async () => {
    const a = await enqueue(entry());
    server(() => Promise.reject(new TypeError("Failed to fetch")));
    await flush(qc);
    expect((await list()).map((e) => [e.id, e.state])).toEqual([[a.id, "waiting"]]);
    expect(onlineManager.isOnline()).toBe(false);
  });

  it("a lost reply is sent again with the same key", async () => {
    const a = await enqueue(entry());
    const calls = server((_c, i) => (i === 0 ? Promise.reject(new TypeError("reset")) : json(201, {})));
    await flush(qc);
    onlineManager.setOnline(true);
    await flush(qc);
    expect(calls.map((c) => c.key)).toEqual([a.id, a.id]);
    expect(await list()).toEqual([]);
  });

  it("logged out: the queue waits for a login instead of failing", async () => {
    await enqueue(entry());
    await enqueue(entry());
    const calls = server(() => json(401, { error: { code: "unauthorized", message: "Log in" } }));
    await flush(qc);
    expect(calls).toHaveLength(1);
    expect((await list()).map((e) => e.state)).toEqual(["waiting", "waiting"]);
    expect(needsLogin()).toBe(true);
    server(() => json(201, {}));
    await resumeAfterLogin(qc);
    expect(needsLogin()).toBe(false);
    expect(await list()).toEqual([]);
  });

  it("a refusal keeps the entry with the reason; a task done since is marked as a conflict", async () => {
    const plain = await enqueue(entry());
    const task = await enqueue(
      entry({ path: "/api/tasks/rule:r/done", body: {}, task: { kind: "water", scope_type: "plant", scope_id: "p" } }),
    );
    server((c) =>
      c.url === "/api/readings"
        ? json(404, { error: { code: "not_found", message: "This no longer exists." } })
        : json(409, { error: { code: "conflict", message: "Water was already done by Claude at 14:12." } }),
    );
    await flush(qc);
    const [p, t] = await list();
    expect([p!.id, p!.state, p!.error, p!.conflict]).toEqual([plain.id, "failed", "This no longer exists.", undefined]);
    expect([t!.id, t!.state, t!.error, t!.conflict]).toEqual([
      task.id,
      "failed",
      "Water was already done by Claude at 14:12.",
      true,
    ]);
  });

  it("one cut off while sending (app closed) is sent again on the next start", async () => {
    const a = await enqueue(entry());
    await update(a.id, { state: "sending" });
    const calls = server(() => json(201, {}));
    await flush(qc);
    expect(calls.map((c) => c.key)).toEqual([a.id]);
  });

  it("a photo on a note made offline waits for the note, and fails with it", async () => {
    const note = await enqueue(entry({ path: "/api/plants/p/journal", body: { id: "n1", text: "Rooting" } }));
    const photo = await enqueue(
      entry({
        path: "/api/photos",
        body: { owner_type: "journal", owner_id: "n1" },
        photo: new Blob(["x"]),
        after: note.id,
      }),
    );
    server(() => json(400, { error: { code: "invalid_input", message: "Text is too long" } }));
    await flush(qc);
    const byId = Object.fromEntries((await list()).map((e) => [e.id, e]));
    expect(byId[note.id]!.state).toBe("failed");
    expect(byId[photo.id]!.state).toBe("failed");
    expect(byId[photo.id]!.error).toBe("Its note didn't sync.");
  });

  it("a photo goes as a form with its file and the time it was taken", async () => {
    await enqueue(
      entry({
        path: "/api/photos",
        body: { owner_type: "plant", owner_id: "p" },
        photo: new Blob(["x"], { type: "image/jpeg" }),
      }),
    );
    const calls = server(() => json(201, {}));
    await flush(qc);
    const form = calls[0]!.body as FormData;
    expect(form.get("owner_id")).toBe("p");
    expect(form.get("taken_at")).toBe("2026-11-25T14:31:00.000Z");
    expect(form.get("file")).toBeInstanceOf(Blob);
  });
});
