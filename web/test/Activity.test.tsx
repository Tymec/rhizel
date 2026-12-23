import type { ActivityEntry } from "@rhizel/shared";
import { todayIn } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SideNav } from "../src/components/SideNav";
import { TimelineList } from "../src/components/Timeline";
import { Activity, dayHeading, localDay } from "../src/pages/Activity";
import { strings } from "../src/strings";
import { ROOM, SYS_ID } from "./fixtures";
import { mockApi, renderAt } from "./render";

const T = strings.activity;
const GROUP = "99999999-9999-4999-8999-999999999999";
const entry = (over: Partial<ActivityEntry>): ActivityEntry => ({
  id: crypto.randomUUID(),
  time: "2026-11-24T08:40:00Z",
  actor: { type: "user", id: null, label: "You" },
  action: "location.create",
  target: { type: "system", id: SYS_ID, label: "DWC tote A" },
  entry: null,
  place_id: ROOM.id,
  data: {},
  reason: null,
  group_id: null,
  undo: null,
  undone: null,
  undoes: null,
  ...over,
});
const reading = entry({
  action: "reading.add",
  time: "2026-11-24T08:39:00Z",
  actor: { type: "assistant", id: null, label: "Claude Code on PC" },
  data: { ph: 6.9 },
  group_id: GROUP,
});
const opened = entry({
  action: "task.open",
  actor: { type: "automation", id: null, label: "Reading check" },
  data: { kind: "ph_adjust", text: "pH 6.9 · target 5.8–6.3" },
  reason: { metric: "ph", value: 6.9, range: { min: 5.8, max: 6.3 } },
  group_id: GROUP,
});
/** What the server sends: whole-group action counts for the groups on the page. */
const groupsOf = (all: ActivityEntry[]) => {
  const out: Record<string, Record<string, number>> = {};
  for (const e of all) {
    if (!e.group_id) continue;
    const key = e.group_id;
    out[key] ??= {};
    out[key][e.action] = (out[key][e.action] ?? 0) + 1;
  }
  return out;
};
const SETTINGS = { timezone: "Europe/Warsaw", digest_time: "08:00", quiet_hours: null, escalate_after_days: 3 };

const routes = (entries: ActivityEntry[], extra: Record<string, unknown> = {}) => ({
  "GET /api/settings": SETTINGS,
  "GET /api/locations": [ROOM],
  "GET /api/activity": (_b: unknown, url: URL) =>
    url.searchParams.get("group_id") === GROUP
      ? { entries: [opened, reading], next: null, groups: groupsOf([opened, reading]) }
      : { entries, next: null, groups: groupsOf(entries) },
  ...extra,
});
const show = () => renderAt(<Activity />, { path: "/activity", url: "/activity" });

describe("Activity", () => {
  it("lists entries with what, who and when", async () => {
    mockApi(routes([opened, reading]));
    show();
    const row = await screen.findByRole("button", { name: /Opened task Adjust pH · DWC tote A/ });
    expect(within(row).getByText("Reading check")).toBeInTheDocument();
    expect(within(row).getByText(/^\d\d:\d\d$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Reading pH 6.9 · DWC tote A/ })).toBeInTheDocument();
  });

  it("an automation's entry says why and what caused it", async () => {
    const user = userEvent.setup();
    mockApi(routes([opened, reading]));
    show();
    await user.click(await screen.findByRole("button", { name: /Opened task Adjust pH/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("pH 6.9 is above the target 5.8 – 6.3")).toBeInTheDocument();
    expect(within(sheet).getByText(T.causedBy)).toBeInTheDocument();
    expect(await within(sheet).findByRole("button", { name: /Reading pH 6.9/ })).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: T.open("DWC tote A") })).toHaveAttribute(
      "href",
      `/systems/${SYS_ID}`,
    );
  });

  it("a logged press reads with the node as the actor and says what it closed", async () => {
    const user = userEvent.setup();
    const press = entry({
      action: "node.button",
      actor: { type: "automation", id: null, label: "Monstera pot node" },
      target: { type: "system", id: SYS_ID, label: "Monstera pot" },
      data: { result: "logged", kinds: ["water"], task_ids: ["t1"], node_id: "n1" },
    });
    mockApi(routes([press]));
    show();
    const row = await screen.findByRole("button", { name: /Watered with the button · Monstera pot/ });
    expect(within(row).getByText("Monstera pot node")).toBeInTheDocument();
    await user.click(row);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(T.actor("automation", "Monstera pot node"))).toBeInTheDocument();
    expect(within(sheet).getByText(strings.activity.press.closed("Water"))).toBeInTheDocument();
  });

  it("a press that logged two kinds and closed one task names the closed one", async () => {
    const user = userEvent.setup();
    const press = entry({
      action: "node.button",
      actor: { type: "automation", id: null, label: "Monstera pot node" },
      target: { type: "system", id: SYS_ID, label: "Monstera pot" },
      data: {
        result: "logged",
        kinds: ["fertilize", "water"],
        closed_kinds: ["water"],
        task_ids: ["t1"],
        node_id: "n1",
      },
    });
    mockApi(routes([press]));
    show();
    await user.click(await screen.findByRole("button", { name: /Fed and watered with the button/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(strings.activity.press.closed("Water"))).toBeInTheDocument();
    expect(within(sheet).queryByText(strings.activity.press.closedMany)).toBeNull();
  });

  it("an ignored press shows its reason", async () => {
    const press = entry({
      action: "node.button",
      actor: { type: "automation", id: null, label: "Monstera pot node" },
      target: { type: "system", id: SYS_ID, label: "Monstera pot" },
      data: { result: "ignored", reason: "recent_log", minutes_ago: 1, kinds: ["water"], node_id: "n1" },
    });
    mockApi(routes([press]));
    show();
    expect(
      await screen.findByRole("button", { name: /Button ignored: already watered 1 min ago · Monstera pot/ }),
    ).toBeInTheDocument();
  });

  it("an area entry's Open link goes to its room, scrolled to the area", async () => {
    const user = userEvent.setup();
    const AREA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const made = entry({
      action: "area.create",
      target: { type: "area", id: AREA, label: "Grow shelf" },
      data: { name: "Grow shelf", kind: "shelf" },
    });
    mockApi(routes([made]));
    show();
    await user.click(await screen.findByRole("button", { name: /Grow shelf/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("link", { name: T.open("Grow shelf") })).toHaveAttribute(
      "href",
      `/places/${ROOM.id}#area-${AREA}`,
    );
  });

  it("a plant put back in its batch: its kept notes, reminders and tasks show, and Open goes to the batch", async () => {
    const user = userEvent.setup();
    const PLANT = "11111111-1111-4111-8111-111111111111";
    const BATCH = "22222222-2222-4222-8222-222222222222";
    const back = entry({
      action: "batch.ungraduate",
      target: { type: "batch", id: BATCH, label: "Pepper batch" },
      data: {
        plant: { id: PLANT, name: "Pepper 1" },
        notes_moved: 2,
        notes: [{ time: "2026-11-20T10:00:00Z", text: "First leaves" }],
        care_rules: [{ kind: "custom", every_days: 7, text: "Mist", enabled: true }],
        tasks: [{ kind: "custom", due: "2026-11-21", state: "skipped", text: "Label it", done_at: null }],
      },
    });
    const old = entry({
      action: "journal.add",
      time: "2026-11-20T10:00:00Z",
      target: {
        type: "plant",
        id: PLANT,
        label: "Pepper 1",
        gone: true,
        moved_to: { type: "batch", id: BATCH, label: "Pepper batch" },
      },
      data: { text: "First leaves" },
    });
    const shed = entry({
      action: "location.create",
      time: "2026-11-19T10:00:00Z",
      target: { type: "location", id: ROOM.id, label: "Shed", gone: true },
    });
    mockApi(routes([back, old, shed]));
    show();
    await user.click(await screen.findByRole("button", { name: /Put Pepper 1 back in the batch/ }));
    let sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(T.movedNotes(2))).toBeInTheDocument();
    expect(within(sheet).getByText(/Note, .*: “First leaves”/)).toBeInTheDocument();
    expect(within(sheet).getByText("Reminder: Mist every 7 days")).toBeInTheDocument();
    expect(within(sheet).getByText("Skipped: Label it, due 21 Nov")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.click(await screen.findByRole("button", { name: /· Pepper 1/ }));
    sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("link", { name: T.open("Pepper batch") })).toHaveAttribute(
      "href",
      `/batches/${BATCH}`,
    );
    await user.keyboard("{Escape}");

    await user.click(await screen.findByRole("button", { name: /· Shed/ }));
    sheet = await screen.findByRole("dialog");
    expect(within(sheet).queryByRole("link")).toBeNull();
  });

  it("the who chips filter on the server", async () => {
    const user = userEvent.setup();
    const calls = mockApi(routes([opened, reading]));
    show();
    await user.click(await screen.findByRole("button", { name: T.who.assistant }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/activity")).toBe(true));
    const fetchMock = vi.mocked(fetch);
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes("actor_type=assistant"))).toBe(true),
    );
  });

  it("opens already filtered from ?actor_type= (the link from Settings › Assistants)", async () => {
    mockApi(routes([opened, reading]));
    renderAt(<Activity />, { path: "/activity", url: "/activity?actor_type=assistant" });
    expect(await screen.findByRole("button", { name: T.who.assistant })).toHaveAttribute("aria-pressed", "true");
    const fetchMock = vi.mocked(fetch);
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes("actor_type=assistant"))).toBe(true),
    );
  });

  it("groups by the local day in the Settings timezone", async () => {
    expect(localDay("2026-11-23T23:30:00Z", "Europe/Warsaw")).toBe("2026-11-24");
    expect(localDay("2026-11-23T23:30:00Z", "UTC")).toBe("2026-11-23");
    mockApi(routes([entry({ time: "2026-11-23T23:30:00Z", action: "care.log", data: { kind: "top_up" } })]));
    show();
    const heading = dayHeading("2026-11-24", todayIn("Europe/Warsaw"));
    expect(await screen.findByRole("region", { name: heading })).toBeInTheDocument();
  });

  it("Show older asks for the next page", async () => {
    const user = userEvent.setup();
    mockApi({
      ...routes([]),
      "GET /api/activity": (_b: unknown, url: URL) =>
        url.searchParams.get("before") === "CUR"
          ? { entries: [entry({ action: "rack.create", target: null })], next: null, groups: {} }
          : { entries: [reading], next: "CUR", groups: groupsOf([reading]) },
    });
    show();
    await user.click(await screen.findByRole("button", { name: T.showOlder }));
    expect(await screen.findByRole("button", { name: /Added rack/ })).toBeInTheDocument();
  });

  it("an import shows as one row", async () => {
    const g = crypto.randomUUID();
    const plant = (n: number) =>
      entry({
        action: "plant.create",
        target: { type: "plant", id: crypto.randomUUID(), label: `P${n}` },
        group_id: g,
      });
    mockApi(routes([plant(1), plant(2), plant(3)]));
    show();
    expect(await screen.findByRole("button", { name: /Added 3 plants/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Added plant · P2/ })).not.toBeInTheDocument();
  });

  it("is empty with a plain line", async () => {
    mockApi(routes([]));
    show();
    expect(await screen.findByText(T.empty)).toBeInTheDocument();
  });
});

describe("via labels", () => {
  it("a timeline row made by an assistant says so", () => {
    mockApi({});
    renderAt(
      <TimelineList
        events={[
          {
            id: "maintenance:1",
            time: "2026-11-24T09:02:00Z",
            kind: "maintenance",
            data: { kind: "watering", via: { type: "assistant", label: "Claude Code on PC" } },
          },
        ]}
      />,
      { path: "/", url: "/" },
    );
    expect(screen.getByText("via Claude Code on PC")).toBeInTheDocument();
  });
});

describe("history of a pot's care", () => {
  it("a log the button made says which node it came from", () => {
    mockApi({});
    renderAt(
      <TimelineList
        events={[
          {
            id: "maintenance:2",
            time: "2026-11-24T09:02:00Z",
            kind: "maintenance",
            data: { kind: "water", via: "button", via_button: "Fig pot node", scope_name: "Fig pot" },
          },
        ]}
      />,
      { path: "/", url: "/" },
    );
    expect(screen.getByText("Water · Fig pot · with Fig pot node's button")).toBeInTheDocument();
  });

  it("a button log from a node with no name says the pot node", () => {
    mockApi({});
    renderAt(
      <TimelineList
        events={[
          {
            id: "maintenance:3",
            time: "2026-11-24T09:02:00Z",
            kind: "maintenance",
            data: { kind: "water", via: "button", via_button: null, scope_name: "Fig pot" },
          },
        ]}
      />,
      { path: "/", url: "/" },
    );
    expect(screen.getByText("Water · Fig pot · with the pot node's button")).toBeInTheDocument();
  });
});

describe("ways in", () => {
  it("the side nav has Activity", async () => {
    mockApi({ "GET /api/auth/me": { authenticated: true }, "GET /api/tasks": [] });
    renderAt(<SideNav />, { path: "/", url: "/" });
    expect(screen.getByRole("link", { name: T.title })).toHaveAttribute("href", "/activity");
  });
});

describe("groups across pages", () => {
  it("an import split over two pages is still one row with the full count", async () => {
    const user = userEvent.setup();
    const g = crypto.randomUUID();
    const plant = (n: number) =>
      entry({
        action: "plant.create",
        target: { type: "plant", id: crypto.randomUUID(), label: `P${n}` },
        group_id: g,
      });
    const all = [plant(1), plant(2), plant(3), plant(4)];
    mockApi({
      ...routes([]),
      "GET /api/activity": (_b: unknown, url: URL) =>
        url.searchParams.get("before") === "CUR"
          ? { entries: all.slice(2), next: null, groups: groupsOf(all) }
          : { entries: all.slice(0, 2), next: "CUR", groups: groupsOf(all) },
    });
    show();
    expect(await screen.findByRole("button", { name: /Added 4 plants/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: T.showOlder }));
    await waitFor(() => expect(screen.queryByRole("button", { name: T.showOlder })).not.toBeInTheDocument());
    expect(screen.getAllByRole("button", { name: /Added 4 plants/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Added plant · P3/ })).not.toBeInTheDocument();
  });
});

describe("an assistant's reason", () => {
  const why = "It was drying out under the lamp";
  const moved = entry({
    action: "plant.end",
    target: { type: "plant", id: SYS_ID, label: "Mint" },
    actor: { type: "assistant", id: null, label: "Claude Code" },
    data: { reason: why },
    reason: { text: why },
  });

  it("shows on the row, and once in the details under Why", async () => {
    const user = userEvent.setup();
    mockApi(routes([moved]));
    show();
    const row = await screen.findByRole("button", { name: /Mint/ });
    expect(within(row).getByText(why)).toHaveClass("activity-row-why");
    await user.click(row);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(T.whyLabel)).toBeInTheDocument();
    expect(within(sheet).getAllByText(why)).toHaveLength(1);
  });

  it("adds no line to an automation's row or an entry without one", async () => {
    mockApi(routes([opened, reading]));
    show();
    const row = await screen.findByRole("button", { name: /Opened task Adjust pH/ });
    expect(row.querySelector(".activity-row-why")).toBeNull();
    expect(screen.getByRole("button", { name: /Reading pH/ }).querySelector(".activity-row-why")).toBeNull();
  });

  it("shows under via in History, as plain text", () => {
    const text = "<b>cleared</b>";
    mockApi({ "GET /api/settings": SETTINGS });
    renderAt(
      <TimelineList
        events={[
          {
            id: "journal:1",
            time: "2026-11-24T08:00:00Z",
            kind: "journal",
            data: { text: "New leaf", via: { type: "assistant", label: "Claude Code", reason: text } },
          },
        ]}
      />,
      { path: "/", url: "/" },
    );
    expect(screen.getByText(text)).toHaveClass("timeline-reason");
    expect(screen.getByText(strings.activity.via("Claude Code"))).toBeInTheDocument();
  });
});
