import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

const code = readFileSync(resolve(process.cwd(), "public/push-sw.js"), "utf8");

/** Runs push-sw.js against a fake service-worker global; returns its listeners and spies. */
function load(fetchStatus = 201, windows: unknown[] = []) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const showNotification = vi.fn(async () => {});
  const openWindow = vi.fn(async () => null);
  const fetchFn = vi.fn(async () => new Response(null, { status: fetchStatus }));
  const subscribe = vi.fn(async () => ({
    toJSON: () => ({ endpoint: "https://push.example/fresh", keys: { p256dh: "p2", auth: "a2" } }),
  }));
  const self = {
    addEventListener: (type: string, fn: (e: unknown) => void) => (listeners[type] = fn),
    registration: { showNotification, pushManager: { subscribe } },
    clients: { matchAll: vi.fn(async () => windows), openWindow },
    location: { origin: "https://h.test" },
  };
  new Function("self", "fetch", code)(self, fetchFn);
  /** Fires an event; resolves when its waitUntil work is done. */
  const fire = async (type: string, e: object) => {
    let work: Promise<unknown> = Promise.resolve();
    listeners[type]!({ ...e, waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  };
  return { fire, showNotification, openWindow, fetchFn, subscribe };
}

const payload = {
  title: "1 to do today",
  body: "Clean · Tote · due today",
  url: "https://h.test/?task=rule%3Ax",
  tag: "digest-2026-11-23",
  actions: [
    { action: "done", title: "Done", post: "/api/tasks/rule:x/done", body: {} },
    { action: "snooze", title: "Snooze 1 d", post: "/api/tasks/rule:x/snooze", body: { days: 1 } },
  ],
};
const notification = (close = vi.fn()) => ({ data: { url: payload.url, actions: payload.actions }, close });

describe("push service worker", () => {
  it("shows the message", async () => {
    const sw = load();
    await sw.fire("push", { data: { json: () => payload } });
    expect(sw.showNotification).toHaveBeenCalledWith(
      "1 to do today",
      expect.objectContaining({
        body: payload.body,
        tag: payload.tag,
        icon: "/icons/icon-192.png",
        data: { url: payload.url, actions: payload.actions },
        actions: [
          { action: "done", title: "Done" },
          { action: "snooze", title: "Snooze 1 d" },
        ],
      }),
    );
  });

  it("Done posts the task", async () => {
    const sw = load();
    const close = vi.fn();
    await sw.fire("notificationclick", { action: "done", notification: notification(close) });
    expect(close).toHaveBeenCalled();
    expect(sw.fetchFn).toHaveBeenCalledWith(
      "/api/tasks/rule:x/done",
      expect.objectContaining({ method: "POST", credentials: "same-origin", body: "{}" }),
    );
    expect(sw.openWindow).not.toHaveBeenCalled();
  });

  it("Snooze sends a day", async () => {
    const sw = load(204);
    await sw.fire("notificationclick", { action: "snooze", notification: notification() });
    expect(sw.fetchFn).toHaveBeenCalledWith(
      "/api/tasks/rule:x/snooze",
      expect.objectContaining({ body: '{"days":1}' }),
    );
  });

  it("a refused Done opens the app", async () => {
    const sw = load(401);
    await sw.fire("notificationclick", { action: "done", notification: notification() });
    expect(sw.openWindow).toHaveBeenCalledWith(payload.url);
  });

  it("a window that can't be steered gets a new one", async () => {
    const win = {
      url: "https://h.test/plants",
      focus: vi.fn(async () => {}),
      navigate: vi.fn(async () => Promise.reject(new TypeError("not controlled"))),
    };
    const sw = load(201, [win]);
    await sw.fire("notificationclick", { action: "", notification: notification() });
    expect(sw.openWindow).toHaveBeenCalledWith(payload.url);
  });

  it("a tap opens the link", async () => {
    const sw = load();
    await sw.fire("notificationclick", { action: "", notification: notification() });
    expect(sw.fetchFn).not.toHaveBeenCalled();
    expect(sw.openWindow).toHaveBeenCalledWith(payload.url);
  });

  it("a replaced subscription moves the device", async () => {
    const sw = load(204);
    const options = { userVisibleOnly: true, applicationServerKey: "k" };
    await sw.fire("pushsubscriptionchange", { oldSubscription: { endpoint: "https://push.example/old", options } });
    expect(sw.subscribe).toHaveBeenCalledWith(options);
    expect(sw.fetchFn).toHaveBeenCalledWith(
      "/api/notify/push/resubscribe",
      expect.objectContaining({ method: "POST", credentials: "same-origin" }),
    );
    const body = JSON.parse((sw.fetchFn.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body).toEqual({
      old_endpoint: "https://push.example/old",
      endpoint: "https://push.example/fresh",
      keys: { p256dh: "p2", auth: "a2" },
    });
  });

  it("the browser's new subscription is used when it gives one", async () => {
    const sw = load(204);
    const fresh = { toJSON: () => ({ endpoint: "https://push.example/given", keys: { p256dh: "p3", auth: "a3" } }) };
    await sw.fire("pushsubscriptionchange", {
      oldSubscription: { endpoint: "https://push.example/old", options: {} },
      newSubscription: fresh,
    });
    expect(sw.subscribe).not.toHaveBeenCalled();
    expect(sw.fetchFn).toHaveBeenCalledWith(
      "/api/notify/push/resubscribe",
      expect.objectContaining({ body: expect.stringContaining("push.example/given") }),
    );
  });
});
