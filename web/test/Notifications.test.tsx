import { TOPIC_WORDS } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INSTALLED_QUERY } from "../src/api/notifyQueries";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { setMedia, setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

const T_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const D_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const NONE = { ok_at: null, error: null, error_at: null };

const settings = (over: Record<string, unknown> = {}) => ({
  timezone: "UTC",
  digest_time: "08:00",
  quiet_hours: { from: "22:00", to: "07:00" },
  escalate_after_days: 3,
  ...over,
});
const heartbeat = (over: Record<string, unknown> = {}) => ({
  enabled: false,
  host: null,
  fail_set: false,
  every_min: 5,
  timeout_s: 10,
  retries: 2,
  retry_delay_s: 30,
  status: NONE,
  ...over,
});
const target = (over: Record<string, unknown> = {}) => ({
  id: T_ID,
  name: "Discord · #garden",
  scheme: "discord",
  topics: ["digest", "urgent"],
  enabled: true,
  status: { ok_at: null, error: "Apprise answered 424", error_at: "2026-11-22T08:00:00Z" },
  ...over,
});
const device = (over: Record<string, unknown> = {}) => ({
  id: D_ID,
  label: "Firefox · Linux",
  created_at: "2026-11-20T10:00:00Z",
  topics: ["*"],
  status: { ok_at: "2026-11-23T08:00:00Z", error: null, error_at: null },
  ...over,
});
const view = (over: Record<string, unknown> = {}) => ({
  apprise: { available: true },
  targets: [target()],
  push: { public_key: "BAAA", devices: [device()] },
  heartbeat: heartbeat(),
  push_ready: true,
  ...over,
});

const open = () =>
  renderAt(<Settings section="notifications" />, { path: "/settings/notifications", url: "/settings/notifications" });

afterEach(() => {
  setWide(false);
  vi.restoreAllMocks();
  localStorage.clear();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

/** A browser that can take push: permission answers `permission`, subscribe gives a fixed endpoint. */
function stubPush(permission: NotificationPermission) {
  vi.stubGlobal("Notification", { permission: "default", requestPermission: vi.fn(async () => permission) });
  vi.stubGlobal("PushManager", function PushManager() {});
  const subscribe = vi.fn(async () => ({
    toJSON: () => ({ endpoint: "https://push.example/abc", keys: { p256dh: "p256", auth: "auth" } }),
  }));
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager: { subscribe, getSubscription: async () => null } }) },
  });
  return subscribe;
}

describe("Notifications — when", () => {
  it("digest time saves from the wheels on Done", async () => {
    const calls = mockApi({
      "GET /api/settings": settings(),
      "PATCH /api/settings": settings({ digest_time: "07:30" }),
      "GET /api/notify": view(),
    });
    open();
    const time = await screen.findByRole("button", { name: strings.notify.digestTime });
    expect(time).toHaveTextContent("08:00");
    await userEvent.click(time);
    await userEvent.click(within(screen.getByRole("listbox", { name: "Hour" })).getByRole("option", { name: "07" }));
    await userEvent.click(within(screen.getByRole("listbox", { name: "Minute" })).getByRole("option", { name: "30" }));
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ digest_time: "07:30" }));
  });

  it("cancelling the time sheet saves nothing", async () => {
    const calls = mockApi({
      "GET /api/settings": settings(),
      "PATCH /api/settings": settings({ digest_time: "07:30" }),
      "GET /api/notify": view(),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: strings.notify.digestTime }));
    await userEvent.click(within(screen.getByRole("listbox", { name: "Hour" })).getByRole("option", { name: "07" }));
    await userEvent.keyboard("{Escape}");
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("digest off", async () => {
    const calls = mockApi({
      "GET /api/settings": settings(),
      "PATCH /api/settings": settings({ digest_time: null }),
      "GET /api/notify": view(),
    });
    open();
    const sw = await screen.findByRole("switch", { name: strings.notify.digest });
    await waitFor(() => expect(sw).toHaveAttribute("aria-checked", "true"));
    await userEvent.click(sw);
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ digest_time: null }));
  });

  it("digest inside quiet hours shows when it goes out", async () => {
    mockApi({ "GET /api/settings": settings({ digest_time: "06:30" }), "GET /api/notify": view() });
    open();
    expect(await screen.findByText(strings.notify.digestWaits("07:00"))).toBeInTheDocument();
  });

  it("late after steps by a day", async () => {
    const calls = mockApi({
      "GET /api/settings": settings(),
      "PATCH /api/settings": settings({ escalate_after_days: 4 }),
      "GET /api/notify": view(),
    });
    open();
    await screen.findByText("3 days");
    await userEvent.click(screen.getByRole("button", { name: `More ${strings.notify.lateAfter}` }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ escalate_after_days: 4 }));
  });

  it("PC: late after field displays singular/plural days and updates via input and arrow keys", async () => {
    setWide(true);
    let currentDays = 1;
    const calls = mockApi({
      "GET /api/settings": () => settings({ escalate_after_days: currentDays }),
      "PATCH /api/settings": (body: Record<string, unknown>) => {
        currentDays = body.escalate_after_days as number;
        return settings({ escalate_after_days: currentDays });
      },
      "GET /api/notify": view(),
    });
    open();
    const input = await screen.findByRole("textbox", { name: strings.notify.lateAfter });
    expect(input).toHaveValue("1");
    expect(input.parentElement).toHaveTextContent("day");
    expect(input.parentElement).not.toHaveTextContent("days");

    await userEvent.click(input);
    await userEvent.keyboard("{ArrowUp}{Enter}");
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ escalate_after_days: 2 }));
    await waitFor(() => expect(input.parentElement).toHaveTextContent("days"));

    await userEvent.clear(input);
    await userEvent.type(input, "3");
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "PATCH").at(-1)?.body).toEqual({ escalate_after_days: 3 }),
    );
    expect(input).toHaveValue("3");
    expect(input.parentElement).toHaveTextContent("days");

    await userEvent.clear(input);
    await userEvent.type(input, "1");
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "PATCH").at(-1)?.body).toEqual({ escalate_after_days: 1 }),
    );
    expect(input).toHaveValue("1");
    expect(input.parentElement).not.toHaveTextContent("days");
    expect(input.parentElement).toHaveTextContent("day");
  });
});

describe("Notifications — off switches", () => {
  it("quiet hours off and on", async () => {
    const calls = mockApi({
      "GET /api/settings": settings({ quiet_hours: null }),
      "PATCH /api/settings": settings(),
      "GET /api/notify": view(),
    });
    open();
    const sw = await screen.findByRole("switch", { name: strings.notify.quietHours });
    await waitFor(() => expect(sw).toHaveAttribute("aria-checked", "false"));
    expect(screen.queryByLabelText(strings.notify.quietFrom)).toBeNull();
    await userEvent.click(sw);
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ quiet_hours: { from: "22:00", to: "07:00" } }),
    );
  });

  it("late after off", async () => {
    const calls = mockApi({
      "GET /api/settings": settings(),
      "PATCH /api/settings": settings({ escalate_after_days: null }),
      "GET /api/notify": view(),
    });
    open();
    const sw = await screen.findByRole("switch", { name: strings.notify.lateAfter });
    await waitFor(() => expect(sw).toHaveAttribute("aria-checked", "true"));
    await userEvent.click(sw);
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ escalate_after_days: null }));
  });

  it("off shows no times or days", async () => {
    mockApi({
      "GET /api/settings": settings({ quiet_hours: null, escalate_after_days: null, digest_time: "06:30" }),
      "GET /api/notify": view(),
    });
    open();
    await screen.findByRole("switch", { name: strings.notify.lateAfter });
    expect(screen.queryByText("3 days")).toBeNull();
    expect(screen.queryByText(strings.notify.digestWaits("07:00"))).toBeNull();
  });
});

describe("Notifications — devices and services", () => {
  it("devices with the same name show the day they were added", async () => {
    mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view({
        push: { public_key: "BAAA", devices: [device(), device({ id: T_ID, created_at: "2026-11-22T10:00:00Z" })] },
      }),
    });
    open();
    const devices = await screen.findByRole("region", { name: strings.notify.devices });
    expect(within(devices).getByRole("button", { name: /Firefox · Linux · added 20 Nov/ })).toBeInTheDocument();
    expect(within(devices).getByRole("button", { name: /Firefox · Linux · added 22 Nov/ })).toBeInTheDocument();
  });

  it("rows say what they receive and how the last send went", async () => {
    mockApi({ "GET /api/settings": settings(), "GET /api/notify": view() });
    open();
    const services = await screen.findByRole("region", { name: strings.notify.services });
    const row = within(services).getByRole("button", { name: /Discord · #garden/ });
    expect(row).toHaveTextContent("Digest, Urgent");
    expect(row).toHaveTextContent(strings.notify.lastFailed);
    const devices = screen.getByRole("region", { name: strings.notify.devices });
    expect(within(devices).getByRole("button", { name: /Firefox · Linux/ })).toHaveTextContent("Everything");
  });

  it("add a service; the link then reads Saved", async () => {
    let targets: unknown[] = [];
    const calls = mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": () => view({ targets }),
      "POST /api/notify/targets": (body: Record<string, unknown>) => {
        targets = [target({ name: body.name, topics: body.topics, status: NONE })];
        return targets[0];
      },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: strings.notify.addService }));
    const sheet = screen.getByRole("dialog");
    await userEvent.type(within(sheet).getByLabelText(strings.notify.name), "Gotify");
    await userEvent.type(within(sheet).getByLabelText(strings.notify.appriseLink), "gotifys://host/token");
    // A new service gets everything but sensor tasks; turning Urgent off leaves the rest.
    await userEvent.click(within(sheet).getByRole("switch", { name: TOPIC_WORDS.urgent.label }));
    await userEvent.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({
        name: "Gotify",
        url: "gotifys://host/token",
        topics: ["digest", "warnings", "node_health"],
        enabled: true,
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(await screen.findByRole("button", { name: /Gotify/ }));
    const link = within(screen.getByRole("dialog")).getByLabelText(strings.notify.appriseLink);
    expect(link).toHaveValue("");
    expect(link).toHaveAttribute("placeholder", strings.notify.savedReplace);
  });

  it('everything stands for every category; turning it on saves ["*"]', async () => {
    const calls = mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view(),
      [`PATCH /api/notify/targets/${T_ID}`]: target({ topics: ["*"] }),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Discord · #garden/ }));
    const sheet = screen.getByRole("dialog");
    const sw = (name: string) => within(sheet).getByRole("switch", { name });
    expect(sw(TOPIC_WORDS.digest.label)).toHaveAttribute("aria-checked", "true");
    expect(sw(TOPIC_WORDS.urgent.label)).toHaveAttribute("aria-checked", "true");
    expect(sw(TOPIC_WORDS.warnings.label)).toHaveAttribute("aria-checked", "false");
    await userEvent.click(sw(strings.notify.everything));
    expect(sw(strings.notify.everything)).toHaveAttribute("aria-checked", "true");
    expect(sw(TOPIC_WORDS.warnings.label)).toBeDisabled();
    await userEvent.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ topics: ["*"] }));
  });

  it("opening a service focuses its switch, not the keyboard", async () => {
    mockApi({ "GET /api/settings": settings(), "GET /api/notify": view() });
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Discord · #garden/ }));
    expect(document.activeElement).toBe(
      within(screen.getByRole("dialog")).getByRole("switch", { name: strings.notify.on("Discord · #garden") }),
    );
  });

  it("a device's chips save at once", async () => {
    const calls = mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view(),
      [`PATCH /api/notify/push/devices/${D_ID}`]: device({ topics: ["urgent"] }),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Firefox · Linux/ }));
    // From everything, turning Urgent off keeps every other category.
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("switch", { name: strings.notify.everything }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("switch", { name: TOPIC_WORDS.urgent.label }));
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "PATCH").at(-1)?.body).toEqual({
        topics: ["digest", "warnings", "node_health", "sensor_tasks"],
      }),
    );
  });

  it("send test shows the error text", async () => {
    mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view(),
      [`POST /api/notify/targets/${T_ID}/test`]: httpError(502, "Apprise answered 424", "send_failed"),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Discord · #garden/ }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: strings.notify.sendTest }));
    expect(await screen.findByText("Apprise answered 424")).toBeInTheDocument();
  });

  it("Apprise not set up on the server", async () => {
    mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view({ apprise: { available: false }, targets: [] }),
    });
    open();
    expect(await screen.findByText(strings.notify.noApprise)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings.notify.addService })).toBeNull();
  });
});

describe("Notifications — this device", () => {
  it("turning on this device registers it", async () => {
    const subscribe = stubPush("granted");
    const calls = mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view({ push: { public_key: "BAAA", devices: [] } }),
      "POST /api/notify/push/devices": { id: D_ID },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: strings.notify.turnOnLabel }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({
        endpoint: "https://push.example/abc",
        keys: { p256dh: "p256", auth: "auth" },
      }),
    );
    expect(subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
    expect(localStorage.getItem("rz-push-device")).toBe(D_ID);
  });

  it("blocked permission says so", async () => {
    stubPush("denied");
    const calls = mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view({ push: { public_key: "BAAA", devices: [] } }),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: strings.notify.turnOnLabel }));
    expect(await screen.findByText(strings.notify.blocked)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("a closed prompt isn't blocked", async () => {
    stubPush("default");
    mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view({ push: { public_key: "BAAA", devices: [] } }),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: strings.notify.turnOnLabel }));
    expect(await screen.findByText(strings.notify.notAllowed)).toBeInTheDocument();
    expect(screen.queryByText(strings.notify.blocked)).toBeNull();
    expect(screen.getByRole("button", { name: strings.notify.turnOnLabel })).toBeInTheDocument();
  });

  it("this device reads as something to turn on, not as a device", async () => {
    stubPush("granted");
    mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view({ push: { public_key: "BAAA", devices: [] } }),
    });
    open();
    const devices = await screen.findByRole("region", { name: strings.notify.devices });
    expect(await within(devices).findByText(strings.notify.notHereYet)).toBeInTheDocument();
    expect(within(devices).getByRole("button", { name: strings.notify.turnOnLabel })).toHaveTextContent("Turn on");
  });

  it("a prompt the browser hid doesn't leave it saving forever", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      stubPush("granted");
      vi.stubGlobal("Notification", { permission: "default", requestPermission: vi.fn(() => new Promise(() => {})) });
      mockApi({
        "GET /api/settings": settings(),
        "GET /api/notify": view({ push: { public_key: "BAAA", devices: [] } }),
      });
      open();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(await screen.findByRole("button", { name: strings.notify.turnOnLabel }));
      await vi.advanceTimersByTimeAsync(31_000);
      expect(await screen.findByText(strings.notify.promptHidden)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: strings.notify.turnOnLabel })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a hidden prompt in the installed app points at the phone's app settings", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      setMedia({ [INSTALLED_QUERY]: true });
      stubPush("granted");
      vi.stubGlobal("Notification", { permission: "default", requestPermission: vi.fn(() => new Promise(() => {})) });
      mockApi({
        "GET /api/settings": settings(),
        "GET /api/notify": view({ push: { public_key: "BAAA", devices: [] } }),
      });
      open();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(await screen.findByRole("button", { name: strings.notify.turnOnLabel }));
      await vi.advanceTimersByTimeAsync(31_000);
      expect(await screen.findByText(strings.notify.promptHiddenApp)).toBeInTheDocument();
    } finally {
      setMedia({});
      vi.useRealTimers();
    }
  });

  it("an app worker that never starts says to reload", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      stubPush("granted");
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: { ready: new Promise(() => {}) },
      });
      mockApi({
        "GET /api/settings": settings(),
        "GET /api/notify": view({ push: { public_key: "BAAA", devices: [] } }),
      });
      open();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(await screen.findByRole("button", { name: strings.notify.turnOnLabel }));
      await vi.advanceTimersByTimeAsync(16_000);
      expect(await screen.findByText(strings.notify.workerNotReady)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a browser push error shows what the browser said", async () => {
    const subscribe = stubPush("granted");
    subscribe.mockRejectedValueOnce(new DOMException("Registration failed - push service error", "AbortError"));
    mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view({ push: { public_key: "BAAA", devices: [] } }),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: strings.notify.turnOnLabel }));
    expect(
      await screen.findByText(strings.notify.pushFailed("Registration failed - push service error")),
    ).toBeInTheDocument();
  });

  it("the registered device is marked as this one", async () => {
    localStorage.setItem("rz-push-device", D_ID);
    stubPush("granted");
    mockApi({ "GET /api/settings": settings(), "GET /api/notify": view() });
    open();
    const devices = await screen.findByRole("region", { name: strings.notify.devices });
    expect(within(devices).getByRole("button", { name: /Firefox · Linux/ })).toHaveTextContent(strings.notify.thisOne);
    expect(within(devices).queryByRole("button", { name: strings.notify.turnOnLabel })).toBeNull();
  });
});

describe("Notifications — heartbeat", () => {
  it("heartbeat saves every_min", async () => {
    const calls = mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view({ heartbeat: heartbeat({ enabled: true, host: "hc-ping.com" }) }),
      "PUT /api/notify/heartbeat": view(),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: /hc-ping\.com/ }));
    const sheet = screen.getByRole("dialog");
    await userEvent.click(within(sheet).getByRole("button", { name: `More ${strings.notify.every}` }));
    await userEvent.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
        enabled: true,
        every_min: 6,
        timeout_s: 10,
        retries: 2,
        retry_delay_s: 30,
      }),
    );
  });

  it("more options hold timeout, retries and the wait", async () => {
    mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view({ heartbeat: heartbeat({ enabled: true, host: "hc-ping.com" }) }),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: /hc-ping\.com/ }));
    const sheet = screen.getByRole("dialog");
    await userEvent.click(within(sheet).getByText(strings.notify.moreOptions));
    expect(within(sheet).getByText("10 s")).toBeVisible();
    expect(within(sheet).getByText("30 s")).toBeVisible();
  });
});

const SAMSUNG =
  "Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0 Mobile Safari/537.36";
const asSamsung = () => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(SAMSUNG);

describe("Notifications — did the test show up", () => {
  const N = strings.notify;
  const TEST = `POST /api/notify/push/devices/${D_ID}/test`;
  const api = (over: Record<string, unknown> = {}) =>
    mockApi({ "GET /api/settings": settings(), "GET /api/notify": view(), [TEST]: null, ...over });
  const sheet = async () => {
    await userEvent.click(await screen.findByRole("button", { name: /Firefox · Linux/ }));
    return within(screen.getByRole("dialog"));
  };
  const send = (dialog: Awaited<ReturnType<typeof sheet>>) =>
    userEvent.click(dialog.getByRole("button", { name: N.sendTest }));
  const mine = () => localStorage.setItem("rz-push-device", D_ID);

  it("asks after this device's own test and takes the focus", async () => {
    mine();
    api();
    open();
    const dialog = await sheet();
    expect(dialog.queryByText(N.didItShow)).toBeNull();
    await send(dialog);
    const question = await dialog.findByRole("group", { name: N.didItShow });
    expect(question).toHaveTextContent(N.testedHere("computer"));
    expect(question).toHaveFocus();
  });

  it("doesn't ask after another device's test", async () => {
    api();
    open();
    const dialog = await sheet();
    await send(dialog);
    expect(await screen.findByText(N.testSent)).toBeInTheDocument();
    expect(dialog.queryByText(N.didItShow)).toBeNull();
  });

  it("Yes closes the question and keeps the focus in the sheet", async () => {
    mine();
    api();
    open();
    const dialog = await sheet();
    await send(dialog);
    await userEvent.click(await dialog.findByRole("button", { name: N.yes }));
    expect(screen.getByText(N.youreSet)).toBeInTheDocument();
    expect(dialog.queryByText(N.didItShow)).toBeNull();
    expect(dialog.getByRole("button", { name: N.sendTest })).toHaveFocus();
  });

  it("No on a computer says to check the browser and offers a service", async () => {
    mine();
    api();
    open();
    const dialog = await sheet();
    await send(dialog);
    await userEvent.click(await dialog.findByRole("button", { name: N.no }));
    const help = dialog.getByRole("group", { name: N.helpLabel });
    expect(help).toHaveFocus();
    expect(help).toHaveTextContent(N.checkBrowserLine);
    expect(help).not.toHaveTextContent(N.installChrome);
    await userEvent.click(within(help).getByRole("button", { name: N.services }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(screen.getByRole("region", { name: N.services })).toHaveFocus());
  });

  it("No in Samsung Internet adds Install from Chrome", async () => {
    asSamsung();
    setMedia({ [INSTALLED_QUERY]: true });
    mine();
    api();
    try {
      open();
      const dialog = await sheet();
      await send(dialog);
      await userEvent.click(await dialog.findByRole("button", { name: N.no }));
      const help = dialog.getByRole("group", { name: N.helpLabel });
      expect(help).toHaveTextContent(N.checkPhoneLine);
      expect(help).toHaveTextContent(N.installChromeLine);
    } finally {
      setMedia({});
    }
  });

  it("a failed test doesn't ask", async () => {
    mine();
    api({ [TEST]: httpError(502, "Push service said no") });
    open();
    const dialog = await sheet();
    await send(dialog);
    expect(await screen.findByText("Push service said no")).toBeInTheDocument();
    expect(dialog.queryByText(N.didItShow)).toBeNull();
  });

  it("a second test asks again", async () => {
    mine();
    api();
    open();
    const dialog = await sheet();
    await send(dialog);
    await userEvent.click(await dialog.findByRole("button", { name: N.no }));
    await send(dialog);
    expect(await dialog.findByRole("group", { name: N.didItShow })).toBeInTheDocument();
    expect(dialog.queryByRole("group", { name: N.helpLabel })).toBeNull();
  });
});

describe("Notifications — Samsung Internet setup steps", () => {
  const N = strings.notify;
  const nothingYet = () =>
    mockApi({
      "GET /api/settings": settings(),
      "GET /api/notify": view({ push: { public_key: "BAAA", devices: [] } }),
      "POST /api/notify/push/devices": { id: D_ID },
    });
  const turnOn = async () => userEvent.click(await screen.findByRole("button", { name: N.turnOnLabel }));
  afterEach(() => setMedia({}));

  it("Turn on opens the steps, and a phone that still refuses says so", async () => {
    asSamsung();
    setMedia({ [INSTALLED_QUERY]: true });
    stubPush("denied");
    const calls = nothingYet();
    open();
    await turnOn();
    const dialog = within(screen.getByRole("dialog", { name: N.stepsTitle }));
    expect(Notification.requestPermission).not.toHaveBeenCalled();
    expect(dialog.getByText(N.stepsWhy)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: N.allowedThem }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(N.stillNot);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("I've allowed them turns this device on", async () => {
    asSamsung();
    setMedia({ [INSTALLED_QUERY]: true });
    stubPush("granted");
    const calls = nothingYet();
    open();
    await turnOn();
    await userEvent.click(screen.getByRole("button", { name: N.allowedThem }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("in a Samsung Internet tab Turn on stays as it was", async () => {
    asSamsung();
    stubPush("granted");
    const calls = nothingYet();
    open();
    await turnOn();
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
