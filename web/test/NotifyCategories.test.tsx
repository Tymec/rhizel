import { DEFAULT_TOPICS, TOPIC_WORDS, TOPICS } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Settings } from "../src/pages/Settings";
import { toggleTopic } from "../src/pages/settings/notifyWords";
import { strings } from "../src/strings";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

const T = strings.notify;
const D_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const T_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const NONE = { ok_at: null, error: null, error_at: null };
const view = (deviceTopics: string[] = [...DEFAULT_TOPICS], targetTopics: string[] = ["*"]) => ({
  apprise: { available: true },
  targets: [{ id: T_ID, name: "Ntfy", scheme: "ntfy", topics: targetTopics, enabled: true, status: NONE }],
  push: {
    public_key: "BAAA",
    devices: [
      { id: D_ID, label: "Galaxy phone", created_at: "2026-11-20T10:00:00Z", topics: deviceTopics, status: NONE },
    ],
  },
  heartbeat: {
    enabled: false,
    host: null,
    fail_set: false,
    every_min: 5,
    timeout_s: 10,
    retries: 2,
    retry_delay_s: 30,
    status: NONE,
  },
  push_ready: true,
});
const settings = { timezone: "UTC", digest_time: "08:00", quiet_hours: null, escalate_after_days: 3 };
const open = (section: "notifications" | "developer" = "notifications") =>
  renderAt(<Settings section={section} />, { path: `/settings/${section}`, url: `/settings/${section}` });

afterEach(() => {
  setWide(false);
  localStorage.clear();
});

describe("toggleTopic", () => {
  it("turning one off from everything keeps the rest; never empty", () => {
    expect(toggleTopic(["*"], "sensor_tasks")).toEqual(TOPICS.filter((t) => t !== "sensor_tasks"));
    expect(toggleTopic(["digest"], "digest")).toEqual(["digest"]);
    expect(toggleTopic(["digest"], "urgent")).toEqual(["digest", "urgent"]);
    expect(toggleTopic(["digest", "urgent"], "*")).toEqual(["*"]);
    expect(toggleTopic(["*"], "*")).toEqual([...TOPICS]);
  });
});

describe("device categories", () => {
  it("a switch per category, each saying what it covers; turning one off saves at once", async () => {
    const calls = mockApi({
      "GET /api/settings": settings,
      "GET /api/notify": view(),
      [`PATCH /api/notify/push/devices/${D_ID}`]: (b: { topics: string[] }) => ({
        ...view().push.devices[0],
        topics: b.topics,
      }),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Galaxy phone/ }));
    const sheet = screen.getByRole("dialog");
    for (const t of TOPICS) expect(within(sheet).getByText(TOPIC_WORDS[t].line)).toBeInTheDocument();
    expect(within(sheet).getByRole("switch", { name: TOPIC_WORDS.sensor_tasks.label })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await userEvent.click(within(sheet).getByRole("switch", { name: TOPIC_WORDS.warnings.label }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ topics: ["digest", "urgent", "node_health"] }),
    );
  });

  it("everything on leaves the rest on and fixed; the last one can't go", async () => {
    mockApi({ "GET /api/settings": settings, "GET /api/notify": view(["*"]) });
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Galaxy phone/ }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByRole("switch", { name: T.everything })).toHaveAttribute("aria-checked", "true");
    expect(within(sheet).getByRole("switch", { name: TOPIC_WORDS.urgent.label })).toBeDisabled();
  });

  it("refuses to turn off the last category", async () => {
    mockApi({ "GET /api/settings": settings, "GET /api/notify": view(["digest"]) });
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Galaxy phone/ }));
    const sheet = screen.getByRole("dialog");
    await userEvent.click(within(sheet).getByRole("switch", { name: TOPIC_WORDS.digest.label }));
    expect(within(sheet).getByText(T.needOne)).toBeInTheDocument();
  });

  it("sends a test of one category", async () => {
    const calls = mockApi({
      "GET /api/settings": settings,
      "GET /api/notify": view(),
      [`POST /api/notify/push/devices/${D_ID}/test`]: undefined,
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Galaxy phone/ }));
    const sheet = screen.getByRole("dialog");
    await userEvent.selectOptions(within(sheet).getByLabelText(T.testWhich), "urgent");
    await userEvent.click(within(sheet).getByRole("button", { name: T.sendTest }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ topic: "urgent" }));
  });
});

describe("wide: who gets what", () => {
  it("one table, a checkbox per category, saved at once", async () => {
    setWide(true);
    const calls = mockApi({
      "GET /api/settings": settings,
      "GET /api/notify": view(),
      [`PATCH /api/notify/targets/${T_ID}`]: (b: { topics: string[] }) => ({ ...view().targets[0], ...b }),
    });
    open();
    const table = await screen.findByRole("table", { name: T.whoGetsWhat });
    expect(within(table).getByRole("checkbox", { name: `Galaxy phone: ${TOPIC_WORDS.urgent.label}` })).toBeChecked();
    expect(within(table).getByRole("checkbox", { name: `Ntfy: ${TOPIC_WORDS.urgent.label}` })).toBeDisabled();
    await userEvent.click(within(table).getByRole("checkbox", { name: `Ntfy: ${T.everything}` }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ topics: [...TOPICS] }));
  });
});

describe("developer", () => {
  it("test systems can be allowed to notify", async () => {
    const calls = mockApi({
      "GET /api/settings": { ...settings, developer_mode: true, notify_test_systems: false },
      "PATCH /api/settings": (b: object) => ({ ...settings, developer_mode: true, ...b }),
      "GET /api/dev/sims": [],
      "GET /api/nodes": [],
      "GET /api/feedback": [],
    });
    open("developer");
    await userEvent.click(await screen.findByRole("switch", { name: strings.developer.notifyTest }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ notify_test_systems: true }));
  });
});
