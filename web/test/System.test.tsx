import { type Layout, siteLabel } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { System } from "../src/pages/System";
import { strings } from "../src/strings";
import { AREA_ID, AREA2_ID, area, plant, ROOM, SYS_ID, species, system } from "./fixtures";
import { mockApi, renderAt } from "./render";

vi.mock("uplot", () => ({
  default: class {
    static paths = { stepped: () => () => null };
    setSize() {}
    destroy() {}
  },
}));
vi.mock("uplot/dist/uPlot.min.css", () => ({}));

const placed = plant();
const loose = plant({ id: "44444444-4444-4444-8444-444444444444", name: "Basil", placement: null });
const S = system();
const emptySpot = `${siteLabel(S.layout as Layout, "R1C2") || strings.lid.spot}, ${strings.lid.empty}`;

function api(extra: Record<string, unknown> = {}) {
  return mockApi({
    [`GET /api/systems/${SYS_ID}`]: S,
    [`GET /api/locations/${ROOM.id}`]: ROOM,
    "GET /api/species": species,
    "GET /api/areas": [],
    "GET /api/affects": [],
    // The system's own plants, or every alive plant (to find the unplaced ones).
    "GET /api/plants": (_b: unknown, url: URL) => (url.searchParams.get("system_id") ? [placed] : [placed, loose]),
    ...extra,
  });
}
const open = () => renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });

describe("System page", () => {
  it("tapping an empty spot offers the plants that aren't anywhere, and places the chosen one there", async () => {
    const user = userEvent.setup();
    const calls = api({
      [`POST /api/plants/${loose.id}/move`]: { plant: { ...loose, placement: placed.placement }, emptied_vessel: null },
    });
    open();
    await user.click(await screen.findByRole("button", { name: emptySpot }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).queryByRole("button", { name: /Habanero 1/ })).toBeNull();
    await user.click(await within(sheet).findByRole("button", { name: /Basil/ }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")).toMatchObject({
        path: `/api/plants/${loose.id}/move`,
        body: { target: { type: "site", id: "s1" } },
      }),
    );
  });

  it("a small system names the plant in its spot, with a link", async () => {
    const one = system({ layout: { type: "single" }, sites: [{ id: "s0", site_key: "main", status: "active" }] });
    api({
      [`GET /api/systems/${SYS_ID}`]: one,
      "GET /api/plants": [plant({ placement: { ...placed.placement, site_key: "main" } })],
    });
    open();
    const spots = await screen.findByRole("region", { name: strings.system.spots });
    const name = await within(spots).findByText("Habanero 1");
    expect(name.closest("a")).toHaveAttribute("href", `/plants/${placed.id}`);
  });

  it("offers a new plant for that spot", async () => {
    const user = userEvent.setup();
    api({ "GET /api/locations": [ROOM], "GET /api/systems": [S], "GET /api/vessels": [] });
    open();
    await user.click(await screen.findByRole("button", { name: emptySpot }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: strings.system.newPlantHere }));
    const dialog = await screen.findByRole("dialog", { name: strings.plants.add });
    expect(await within(dialog).findByRole("radio", { name: "Row 1 · spot 2, free" })).toBeChecked();
  });

  it("picks the active site when an older removed site had the same key", async () => {
    const user = userEvent.setup();
    const withRemoved = system({
      sites: [
        { id: "s0", site_key: "R1C1", status: "active" },
        { id: "s1-old", site_key: "R1C2", status: "removed" },
        { id: "s1-new", site_key: "R1C2", status: "active" },
      ],
    });
    const calls = api({
      [`GET /api/systems/${SYS_ID}`]: withRemoved,
      [`POST /api/plants/${loose.id}/move`]: { plant: { ...loose, placement: placed.placement }, emptied_vessel: null },
    });
    open();
    await user.click(await screen.findByRole("button", { name: emptySpot }));
    await user.click(await within(screen.getByRole("dialog")).findByRole("button", { name: /Basil/ }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")).toMatchObject({
        body: { target: { type: "site", id: "s1-new" } },
      }),
    );
  });

  it("says so when every plant already has a place", async () => {
    const user = userEvent.setup();
    api({ "GET /api/plants": [placed] });
    open();
    await user.click(await screen.findByRole("button", { name: emptySpot }));
    expect(within(screen.getByRole("dialog")).getByText(strings.system.noLoosePlants)).toBeInTheDocument();
  });
});

describe("Editing a system", () => {
  it("can move it to another room, leaving its rack", async () => {
    const user = userEvent.setup();
    const other = { ...ROOM, id: "66666666-6666-4666-8666-666666666666", name: "Attic" };
    const calls = api({ "GET /api/locations": [ROOM, other], [`PATCH /api/systems/${SYS_ID}`]: S });
    open();
    await user.click(await screen.findByRole("button", { name: strings.system.menu }));
    await user.click(screen.getByRole("button", { name: strings.system.edit }));
    await user.selectOptions(await screen.findByLabelText(strings.system.room), other.id);
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ location_id: other.id, rack_id: null }),
    );
  });
});

describe("Editing a system: the Area field", () => {
  const sill = area({ id: AREA2_ID, name: "Windowsill", kind: "windowsill", sort: 1 });
  async function openEdit(extra: Record<string, unknown> = {}) {
    const user = userEvent.setup();
    const other = { ...ROOM, id: "66666666-6666-4666-8666-666666666666", name: "Attic" };
    const calls = api({
      "GET /api/locations": [ROOM, other],
      "GET /api/areas": (_b: unknown, url: URL) =>
        url.searchParams.get("location_id") === ROOM.id ? [area(), sill] : [],
      [`PATCH /api/systems/${SYS_ID}`]: S,
      ...extra,
    });
    open();
    await user.click(await screen.findByRole("button", { name: strings.system.menu }));
    await user.click(screen.getByRole("button", { name: strings.system.edit }));
    return { user, calls, other };
  }

  it("picking an area sends area_id alone beside the usual fields", async () => {
    const { user, calls } = await openEdit();
    await user.selectOptions(await screen.findByLabelText(strings.areas.field), AREA2_ID);
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: S.name, notes: null, area_id: AREA2_ID }),
    );
  });

  it("a room move clears the area and sends no area_id", async () => {
    const { user, calls, other } = await openEdit({
      [`GET /api/systems/${SYS_ID}`]: system({ area_id: AREA_ID, area_name: "Grow shelf" }),
    });
    expect(await screen.findByLabelText(strings.areas.field)).toHaveValue(AREA_ID);
    await user.selectOptions(screen.getByLabelText(strings.system.room), other.id);
    expect(screen.queryByLabelText(strings.areas.field)).toBeNull();
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({
        name: S.name,
        notes: null,
        location_id: other.id,
        rack_id: null,
      }),
    );
  });
});

describe("System page care", () => {
  const today = new Date().toLocaleDateString("sv");
  const rules = [
    {
      id: "r1",
      scope_type: "system",
      scope_id: SYS_ID,
      kind: "top_up",
      every_days: 3,
      learn: false,
      text: null,
      enabled: true,
      source: "template",
    },
    {
      id: "r2",
      scope_type: "system",
      scope_id: SYS_ID,
      kind: "calibrate",
      every_days: 21,
      learn: false,
      text: null,
      enabled: true,
      source: "template",
    },
  ];
  const care = [
    {
      scope: { type: "system", id: SYS_ID, name: "DWC tote A" },
      kinds: [
        {
          kind: "top_up",
          rule_id: "r1",
          every_days: 3,
          learned: false,
          text: null,
          last_done: today,
          due: null,
          state: "ok",
        },
        {
          kind: "calibrate",
          rule_id: "r2",
          every_days: 21,
          learned: false,
          text: null,
          last_done: null,
          due: null,
          state: "ok",
        },
      ],
    },
  ];
  const careApi = (extra: Record<string, unknown> = {}) =>
    api({
      "GET /api/care/status": care,
      "GET /api/care/rules": rules,
      "GET /api/readings/latest": { ph: { value: 6.1, time: new Date().toISOString() } },
      [`GET /api/systems/${SYS_ID}/targets`]: [
        { metric: "ph", limits: { min: 5.8, max: 6.3 }, from: "plants", plants: [5.8, 6.3], set_on: null },
      ],
      [`GET /api/systems/${SYS_ID}/timeline`]: [
        {
          id: "maintenance:m1",
          time: new Date().toISOString(),
          kind: "maintenance",
          data: { kind: "top_up", litres: 2 },
        },
      ],
      ...extra,
    });

  it("system page shows care, readings and reminders", async () => {
    careApi();
    open();
    expect(await screen.findByRole("button", { name: /^Top up/ })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: strings.readings.title })).toHaveTextContent("5.8–6.3");
    const reminders = await screen.findByRole("region", { name: strings.reminders.title });
    expect(within(reminders).getByText(strings.care.every(21))).toBeInTheDocument();
  });

  describe("what watches a pot's care", () => {
    const watch = (over: object) => ({
      state: "watched",
      kind: "water",
      node_id: "n1",
      node_name: "Fig pot node",
      reason: null,
      since: null,
      ...over,
    });
    const status = (kind: string, state: string, w: object, over: object = {}) => [
      {
        scope: { type: "system", id: SYS_ID, name: "DWC tote A" },
        kinds: [
          {
            kind,
            rule_id: null,
            every_days: null,
            learned: false,
            text: null,
            last_done: null,
            due: null,
            state,
            watch: w,
            ...over,
          },
        ],
      },
    ];

    it("the pot's care row says it is watched by the node", async () => {
      careApi({
        "GET /api/care/status": status("water", "overdue", watch({}), {
          due: today,
          hint: "Dry now · 27 %, dry at 30 %",
        }),
      });
      open();
      expect(await screen.findByText(new RegExp(strings.care.watch.watchedBy("Fig pot node")))).toBeInTheDocument();
    });

    it("schedule state shows the offline sentence", async () => {
      const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
      careApi({
        "GET /api/care/status": status("water", "ok", watch({ state: "schedule", reason: "offline", since }), {
          every_days: 7,
          last_done: today,
          rule_id: "r1",
        }),
      });
      open();
      expect(await screen.findByText(/Every 7 d while Fig pot node has been offline since /)).toBeInTheDocument();
    });

    it("a pot with nothing to fall back on says not watched and to check the gauge", async () => {
      const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
      careApi({
        "GET /api/care/status": status(
          "top_up",
          "none",
          watch({ state: "not_watched", kind: "top_up", node_name: "Peace lily node", reason: "offline", since }),
        ),
      });
      open();
      const tile = await screen.findByRole("button", { name: /^Top up: not watched/ });
      expect(tile).toHaveTextContent(/Peace lily node has been offline since .*Check the water gauge yourself\./);
    });
  });

  it("tapping a reading opens its chart", async () => {
    const series = {
      points: [[Date.now() - 60_000, 6.1]],
      binary: false,
      unit: null,
      stats: { min: 6.1, avg: 6.1, max: 6.1 },
      manual: [],
      care: [],
      gaps: [],
      limits: { min: 5.8, max: 6.3 },
      band: [5.8, 6.3],
    };
    const calls = careApi({ [`GET /api/systems/${SYS_ID}/series`]: series });
    open();
    await userEvent.click(await screen.findByRole("button", { name: strings.chart.open("pH") }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("group", { name: strings.chart.rangeLabel })).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.path === `/api/systems/${SYS_ID}/series`)).toBe(true));
    expect(await within(sheet).findByText(strings.chart.lowest)).toBeInTheDocument();
  });

  it("a reminder can be turned into no reminder", async () => {
    const user = userEvent.setup();
    const calls = careApi({ "PATCH /api/care/rules/r2": { ...rules[1], every_days: null } });
    open();
    const reminders = await screen.findByRole("region", { name: strings.reminders.title });
    await user.click((await within(reminders).findAllByRole("button", { name: strings.reminders.edit }))[1]!);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: strings.reminders.noReminder }));
    await user.click(within(dialog).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ every_days: null }));
  });

  it("a custom reminder can be added", async () => {
    const user = userEvent.setup();
    const calls = careApi({
      "POST /api/care/rules": { ...rules[0], id: "r9", kind: "custom", text: "Wipe the lid", source: "user" },
    });
    open();
    const reminders = await screen.findByRole("region", { name: strings.reminders.title });
    await user.click(within(reminders).getByRole("button", { name: strings.reminders.add }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(strings.reminders.kind), "custom");
    await user.type(within(dialog).getByLabelText(strings.reminders.text), "Wipe the lid");
    await user.click(within(dialog).getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({
        scope_type: "system",
        scope_id: SYS_ID,
        kind: "custom",
        every_days: 7,
        text: "Wipe the lid",
      }),
    );
  });

  it("system history lists its top-ups", async () => {
    careApi();
    open();
    const history = await screen.findByRole("region", { name: strings.plant.history });
    expect(await within(history).findByText("Top up · 2 L")).toBeInTheDocument();
  });
});

describe("System money card", () => {
  it("says all of this month's cost is on its plants", async () => {
    api({
      "GET /api/costs/scope": {
        month_minor: 1413,
        lifetime_minor: 5810,
        gave_back_minor: 0,
        passed_on: { month_minor: 1413, lifetime_minor: 5810, plants: 4, batches: 0 },
        parts: [],
        month_parts: [],
        since: "2026-09-02",
        badge: null,
      },
    });
    open();
    const card = await screen.findByRole("region", { name: strings.costs.money.title });
    expect(within(card).getByText(strings.costs.money.allOfIt("4 plants"), { exact: false })).toBeInTheDocument();
  });
});

describe("System photos", () => {
  it("shows the newest 8 with See all, and a tapped tile opens the viewer here", async () => {
    const user = userEvent.setup();
    const events = Array.from({ length: 9 }, (_, i) => ({
      id: `photo:p${i + 1}`,
      kind: "photo",
      time: new Date(Date.UTC(2026, 11, 10 - i, 10)).toISOString(),
      title: "Photo",
      detail: null,
      data: {
        photo_id: `p${i + 1}`,
        owner_type: "system",
        owner_id: SYS_ID,
        caption: `Shot ${i + 1}`,
        thumb_url: `/api/photos/p${i + 1}/thumb`,
        full_url: `/api/photos/p${i + 1}/full`,
      },
    }));
    api({ [`GET /api/systems/${SYS_ID}/timeline`]: events });
    open();
    expect(await screen.findByRole("link", { name: "See all 9" })).toHaveAttribute("href", `/gallery?system=${SYS_ID}`);
    expect(screen.queryAllByRole("link", { name: /Shot/ })).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Shot 1" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Caption")).toHaveValue("Shot 1");
  });
});
