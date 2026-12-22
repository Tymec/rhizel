import { HEAT_MESSAGES } from "@rhizel/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { shortDay } from "../src/components/care/careWords";
import { Batch } from "../src/pages/Batch";
import { Equipment } from "../src/pages/Equipment";
import { SpeciesDetail } from "../src/pages/Species";
import { Today } from "../src/pages/Today";
import { Vessel } from "../src/pages/Vessel";
import { strings } from "../src/strings";
import { batch, EQUIPMENT_ID, equipment, ROOM, settingsFixture, species, VESSEL_ID, vessel } from "./fixtures";
import { setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

const S = strings.heat;
const PEPPER_ID = "99999999-9999-4999-8999-999999999999";
const JAR_ID = "99999999-9999-4999-8999-999999999998";
const BATCH_TRAY_ID = "99999999-9999-4999-8999-999999999997";
const SINCE = "2026-12-08T10:00:00Z";

afterEach(() => setWide(false));

const heater = (over: Record<string, unknown> = {}) => ({
  ...equipment({ kind: "heater", name: "Seed mat", setpoint_c: 26, ...over }),
  month_cost_minor: null,
  month_kwh: null,
  readings: [],
});
const tomato = vessel({ name: "Tomato tray" });
const pepper = vessel({ id: PEPPER_ID, name: "Pepper tray" });
const jar = vessel({ id: JAR_ID, name: "Jar", kind: "jar", active_batches: 0, display_count: 2 });
const place = { type: "vessel", id: VESSEL_ID, name: "Tomato tray", since: SINCE, batches: 2 };
const warms = (places: unknown[] = [place]) => ({
  equipment_id: EQUIPMENT_ID,
  name: "Seed mat",
  setpoint_c: 26,
  places,
});

function heaterPage(current = warms(), over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const calls = mockApi({
    [`GET /api/equipment/${EQUIPMENT_ID}`]: heater(over),
    [`GET /api/equipment/${EQUIPMENT_ID}/warms`]: current,
    [`PUT /api/equipment/${EQUIPMENT_ID}/warms`]: warms([]),
    "GET /api/locations": [ROOM],
    "GET /api/settings": settingsFixture(),
    "GET /api/species": species,
    "GET /api/vessels": [tomato, pepper, jar],
    "GET /api/systems": [],
    "GET /api/seed-batches": [batch({ sown_at: "2026-12-01" })],
    ...extra,
  });
  renderAt(<Equipment />, { path: "/equipment/:id", url: `/equipment/${EQUIPMENT_ID}` });
  return calls;
}

async function openMove(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: S.warms.moveLabel("Seed mat") }));
  const sheet = screen.getByRole("dialog");
  await within(sheet).findByRole("checkbox", { name: /Pepper tray/ });
  return sheet;
}

describe("Heater page: Warms now", () => {
  it("lists what is warm and since when, in place of Reaches", async () => {
    heaterPage();
    const card = await screen.findByRole("region", { name: S.warms.title });
    const row = await within(card).findByRole("link", { name: /Tomato tray/ });
    expect(row).toHaveAttribute("href", `/vessels/${VESSEL_ID}`);
    expect(within(card).getByText(`2 seed batches · since ${shortDay(SINCE)}`)).toBeInTheDocument();
    expect(screen.queryByText(strings.gear.page.reaches)).toBeNull();
  });

  it("a whole-room heater keeps Reaches and gets no Move", async () => {
    const calls = heaterPage(warms(), {
      reaches: { whole_room: true, counts: { systems: 0, vessels: 1, plants: 0 }, areas: [], items: [] },
    });
    expect(await screen.findByText(strings.gear.page.reaches)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: S.warms.title })).toBeNull();
    expect(calls.some((c) => c.path.endsWith("/warms"))).toBe(false);
  });

  it("moving the mat says what comes off, names the action and sends the whole list", async () => {
    const user = userEvent.setup();
    const calls = heaterPage();
    const sheet = await openMove(user);
    expect(within(sheet).getByRole("region", { name: S.move.trays })).toBeInTheDocument();
    expect(within(sheet).getByRole("region", { name: S.move.others(ROOM.name) })).toBeInTheDocument();
    expect(within(sheet).getByRole("checkbox", { name: /Jar/ })).not.toBeChecked();
    expect(within(sheet).getByRole("button", { name: S.move.keep })).toBeDisabled();

    await user.click(within(sheet).getByRole("checkbox", { name: /Tomato tray/ }));
    await user.click(within(sheet).getByRole("checkbox", { name: /Pepper tray/ }));
    expect(within(sheet).getByText(S.move.comesOff(["Tomato tray"]))).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: S.move.moveTo("Pepper tray") }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual({
      places: [{ type: "vessel", id: PEPPER_ID }],
      was: [{ type: "vessel", id: VESSEL_ID }],
    });
    expect(screen.getByRole("status")).toHaveTextContent(S.move.moved("Seed mat", ["Pepper tray"]));
  });

  it("lists what it warms now first, then trays the way a person counts them", async () => {
    const user = userEvent.setup();
    const tray = (n: number, id: string) => vessel({ id, name: `Tray ${n}` });
    heaterPage(warms(), {}, { "GET /api/vessels": [tray(10, JAR_ID), pepper, tray(4, BATCH_TRAY_ID), tomato] });
    const sheet = await openMove(user);
    const group = within(sheet).getByRole("region", { name: S.move.trays });
    const names = within(group)
      .getAllByRole("checkbox")
      .map((c) => c.closest("label")!.querySelector(".kit-row-title")!.textContent);
    expect(names).toEqual(["Tomato tray", "Pepper tray", "Tray 4", "Tray 10"]);
  });

  it("nothing ticked reads Take off all, and two can be warm at once", async () => {
    setWide(true);
    const user = userEvent.setup();
    const calls = heaterPage();
    const sheet = await openMove(user);
    await user.click(within(sheet).getByRole("checkbox", { name: /Pepper tray/ }));
    expect(within(sheet).getByRole("button", { name: S.move.warmToo("Pepper tray") })).toBeEnabled();
    await user.click(within(sheet).getByRole("checkbox", { name: /Pepper tray/ }));
    await user.click(within(sheet).getByRole("checkbox", { name: /Tomato tray/ }));
    await user.click(within(sheet).getByRole("button", { name: S.move.takeOffAll }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
        places: [],
        was: [{ type: "vessel", id: VESSEL_ID }],
      }),
    );
  });

  it("a plant it warms stays in the list so saving keeps it", async () => {
    const user = userEvent.setup();
    const plant = { type: "plant", id: JAR_ID, name: "Lone basil", since: SINCE, batches: 0 };
    const calls = heaterPage(warms([plant]));
    const sheet = await openMove(user);
    await user.click(within(sheet).getByRole("checkbox", { name: /Pepper tray/ }));
    await user.click(within(sheet).getByRole("button", { name: S.move.warmToo("Pepper tray") }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
        places: [
          { type: "plant", id: JAR_ID },
          { type: "vessel", id: PEPPER_ID },
        ],
        was: [{ type: "plant", id: JAR_ID }],
      }),
    );
  });

  it("a place added elsewhere while the sheet is open stays warm", async () => {
    const user = userEvent.setup();
    const jarPlace = { ...place, id: JAR_ID, name: "Jar", batches: 0 };
    let asked = 0;
    let answer = (_: unknown) => {};
    const second = new Promise((r) => {
      answer = r;
    });
    const calls = heaterPage(
      warms(),
      {},
      {
        [`GET /api/equipment/${EQUIPMENT_ID}/warms`]: () => (++asked === 1 ? warms() : second),
      },
    );
    const sheet = await openMove(user);
    // Opening the sheet asks again; the grower ticks before the answer is in.
    expect(asked).toBe(2);
    await user.click(within(sheet).getByRole("checkbox", { name: /Pepper tray/ }));
    answer(warms([place, jarPlace]));
    await waitFor(() => expect(within(sheet).getByRole("checkbox", { name: /Jar/ })).toBeChecked());
    await user.click(within(sheet).getByRole("button", { name: S.move.warmToo("Pepper tray") }));
    const now = [VESSEL_ID, JAR_ID].map((id) => ({ type: "vessel", id }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
        places: [...now, { type: "vessel", id: PEPPER_ID }],
        was: now,
      }),
    );
  });

  it("says so when what it warms was changed meanwhile, and keeps the sheet open", async () => {
    const user = userEvent.setup();
    heaterPage(
      warms(),
      {},
      {
        [`PUT /api/equipment/${EQUIPMENT_ID}/warms`]: httpError(409, HEAT_MESSAGES.changed),
      },
    );
    const sheet = await openMove(user);
    await user.click(within(sheet).getByRole("checkbox", { name: /Pepper tray/ }));
    await user.click(within(sheet).getByRole("button", { name: S.move.warmToo("Pepper tray") }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(HEAT_MESSAGES.changed);
  });

  it("a failed save keeps the sheet open and says why", async () => {
    const user = userEvent.setup();
    heaterPage(warms(), {}, { [`PUT /api/equipment/${EQUIPMENT_ID}/warms`]: httpError(500, "Broke", "internal") });
    const sheet = await openMove(user);
    await user.click(within(sheet).getByRole("checkbox", { name: /Pepper tray/ }));
    await user.click(within(sheet).getByRole("button", { name: S.move.warmToo("Pepper tray") }));
    expect(await within(sheet).findByRole("alert")).toBeInTheDocument();
  });
});

const matWarms = (name: string, id: string, places: unknown[]) => ({
  equipment_id: id,
  name,
  setpoint_c: 26,
  places,
});
const trayHeat = (heaters: unknown[], on: unknown[] = []) => ({ vessel_id: PEPPER_ID, on, heaters, whole_room: [] });

function trayPage(heat: unknown) {
  const calls = mockApi({
    [`GET /api/vessels/${PEPPER_ID}`]: pepper,
    [`GET /api/vessels/${PEPPER_ID}/heat`]: heat,
    [`POST /api/vessels/${PEPPER_ID}/heat`]: heat,
    [`DELETE /api/vessels/${PEPPER_ID}/heat`]: heat,
    "GET /api/locations": [ROOM],
    "GET /api/species": species,
    "GET /api/affects": [],
    "GET /api/seed-batches": [],
    "GET /api/plants": [],
    "GET /api/vessels": [pepper],
    "GET /api/systems": [],
    "GET /api/settings": settingsFixture(),
  });
  renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${PEPPER_ID}` });
  return calls;
}

const posted = (calls: ReturnType<typeof trayPage>) => calls.find((c) => c.method === "POST")?.body;

describe("Tray page: on and off heat", () => {
  it("offers Put on heat, and moving the mat here leaves the other tray", async () => {
    const user = userEvent.setup();
    const calls = trayPage(trayHeat([matWarms("Seed mat", EQUIPMENT_ID, [place])]));
    await user.click(await screen.findByRole("button", { name: S.tray.put }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByText("26 °C · now under Tomato tray")).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: S.tray.moveHere }));
    await waitFor(() => expect(posted(calls)).toEqual({ equipment_id: EQUIPMENT_ID, also: false }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(S.tray.on("Seed mat")));
  });

  it("can warm both trays", async () => {
    const user = userEvent.setup();
    const calls = trayPage(trayHeat([matWarms("Seed mat", EQUIPMENT_ID, [place])]));
    await user.click(await screen.findByRole("button", { name: S.tray.put }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: S.tray.warmBoth }));
    await waitFor(() => expect(posted(calls)).toEqual({ equipment_id: EQUIPMENT_ID, also: true }));
  });

  it("with several heaters, one is picked first", async () => {
    const user = userEvent.setup();
    const calls = trayPage(trayHeat([matWarms("Seed mat", EQUIPMENT_ID, [place]), matWarms("Small mat", JAR_ID, [])]));
    await user.click(await screen.findByRole("button", { name: S.tray.put }));
    const sheet = screen.getByRole("dialog");
    await user.click(within(sheet).getByRole("radio", { name: /Small mat/ }));
    expect(within(sheet).queryByRole("button", { name: S.tray.warmBoth })).toBeNull();
    await user.click(within(sheet).getByRole("button", { name: S.tray.put }));
    await waitFor(() => expect(posted(calls)).toEqual({ equipment_id: JAR_ID, also: false }));
  });

  it("a tray on a mat takes off heat in one tap", async () => {
    const user = userEvent.setup();
    const on = { equipment_id: EQUIPMENT_ID, name: "Seed mat", setpoint_c: 26, since: SINCE };
    const calls = trayPage(trayHeat([matWarms("Seed mat", EQUIPMENT_ID, [])], [on]));
    await user.click(await screen.findByRole("button", { name: S.tray.takeOff }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(S.tray.off));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a room without a movable heater offers neither", async () => {
    trayPage(trayHeat([]));
    await screen.findByRole("region", { name: strings.gear.affects.title });
    expect(screen.queryByRole("button", { name: S.tray.put })).toBeNull();
    expect(screen.queryByRole("button", { name: S.tray.takeOff })).toBeNull();
  });
});

const group = (over: Record<string, unknown> = {}) => ({
  batches: 0,
  sown: 0,
  sprouted: 0,
  rate: null,
  days_to_first_sprout: null,
  whole_room: 0,
  ...over,
});
const comparison = (over: Record<string, unknown> = {}) => ({
  species_id: "capsicum-chinense",
  on_heat: group({ batches: 3, sown: 36, sprouted: 31, rate: 31 / 36, days_to_first_sprout: 5 }),
  no_heat: group({ batches: 2, sown: 24, sprouted: 14, rate: 14 / 24 }),
  enough: true,
  left_out: { part: 1, not_known: 4, not_counted: 0 },
  ...over,
});
const batchHeat = (over: Record<string, unknown> = {}) => ({
  class: "part",
  recorded_since: "2026-11-01",
  days_on_heat: 9,
  days: 14,
  until_sprout: { days_on_heat: 5, days: 5, sprouted_on: "2026-12-13" },
  spans: [
    { equipment_id: null, name: null, from: "2026-12-17", to: null, days: 5, setpoint_c: null },
    { equipment_id: EQUIPMENT_ID, name: "Seed mat", from: "2026-12-08", to: "2026-12-16", days: 9, setpoint_c: 26 },
  ],
  whole_room: [],
  ...over,
});

function batchPage(heat: unknown, compare: unknown = comparison()) {
  const b = batch({ days_to_first_sprout: 5 });
  const calls = mockApi({
    [`GET /api/seed-batches/${b.id}`]: b,
    [`GET /api/seed-batches/${b.id}/heat`]: { heat, compare },
    [`GET /api/vessels/${VESSEL_ID}`]: tomato,
    "GET /api/species": species,
    "GET /api/photos": [],
    "GET /api/settings": settingsFixture(),
  });
  renderAt(<Batch />, { path: "/batches/:id", url: `/batches/${b.id}` });
  return calls;
}

describe("Heated or not", () => {
  it("the Heat card lists the spans, the days and the first sprout", async () => {
    batchPage(batchHeat());
    const card = await screen.findByRole("region", { name: S.batch.title });
    expect(within(card).getByText(S.batch.days(9, 14))).toBeInTheDocument();
    expect(within(card).getByText("8 Dec to 16 Dec · 26 °C")).toBeInTheDocument();
    expect(within(card).getByText(S.batch.since("17 Dec"))).toBeInTheDocument();
    expect(within(card).getByText(S.batch.sproutOn(5))).toBeInTheDocument();
  });

  it("compares counts first, with the percent and what was left out, and links the plant kind on a wide screen", async () => {
    setWide(true);
    batchPage(batchHeat());
    const card = await screen.findByRole("region", { name: S.compare.title("Habanero") });
    expect(within(card).getByText("31 of 36 sprouted")).toBeInTheDocument();
    expect(within(card).getByText("86% · first sprout after 5 days")).toBeInTheDocument();
    expect(within(card).getByText(S.compare.leftOut([S.compare.part(1), S.compare.notKnown(4)]))).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: S.compare.all("habanero") })).toHaveAttribute(
      "href",
      "/settings/species/capsicum-chinense",
    );
  });

  it("below the minimum there is no percent, only counts and what is needed", async () => {
    batchPage(
      batchHeat(),
      comparison({
        enough: false,
        on_heat: group({ batches: 1, sown: 8, sprouted: 5 }),
        no_heat: group(),
      }),
    );
    const card = await screen.findByRole("region", { name: S.compare.title("Habanero") });
    expect(within(card).getByText(S.compare.tooFew)).toBeInTheDocument();
    expect(within(card).getByText(S.compare.sprouted(5, 8))).toBeInTheDocument();
    expect(within(card).getByText(S.compare.none)).toBeInTheDocument();
    expect(within(card).getByText(S.compare.minimum(2, 20))).toBeInTheDocument();
    expect(card).not.toHaveTextContent("%");
    expect(within(card).queryByText(S.compare.caveat)).toBeNull();
  });

  it("an old batch says Not known and has no comparison of its own", async () => {
    batchPage(batchHeat({ class: "not_known", days_on_heat: null, until_sprout: null, spans: [] }));
    const card = await screen.findByRole("region", { name: S.batch.title });
    expect(within(card).getByText(S.batch.notKnown)).toBeInTheDocument();
    expect(within(card).queryByText(S.batch.off)).toBeNull();
    expect(screen.queryByRole("region", { name: S.compare.title("Habanero") })).toBeNull();
  });

  it("says when a heater warmed the whole room", async () => {
    batchPage(batchHeat({ whole_room: [{ equipment_id: JAR_ID, name: "Room heater" }] }));
    expect(await screen.findByText(S.batch.wholeRoom(["Room heater"]))).toBeInTheDocument();
  });
});

describe("Plant kind page", () => {
  const speciesPage = (compare: unknown) => {
    mockApi({
      "GET /api/species/capsicum-chinense": species[0],
      "GET /api/species/capsicum-chinense/heat": compare,
      "GET /api/settings": settingsFixture(),
      "GET /api/market-prices": [],
    });
    renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
  };

  it("carries the same comparison", async () => {
    speciesPage(comparison());
    const card = await screen.findByRole("region", { name: S.compare.title("Habanero") });
    expect(within(card).getByText("14 of 24 sprouted")).toBeInTheDocument();
    expect(within(card).queryByRole("link")).toBeNull();
  });

  it("shows neither card when no batch of the kind was ever on heat", async () => {
    const calls = batchPage(
      batchHeat({
        class: "no_heat",
        days_on_heat: 0,
        until_sprout: { days_on_heat: 0, days: 5, sprouted_on: "2026-12-13" },
        spans: [{ equipment_id: null, name: null, from: "2026-12-08", to: null, days: 14, setpoint_c: null }],
      }),
      comparison({
        enough: false,
        on_heat: group(),
        no_heat: group({ batches: 3, sown: 30, sprouted: 20 }),
        left_out: { part: 0, not_known: 0, not_counted: 2 },
      }),
    );
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/heat"))).toBe(true));
    // Let the answer render.
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(screen.queryByRole("region", { name: S.batch.title })).toBeNull();
    expect(screen.queryByRole("region", { name: S.compare.title("Habanero") })).toBeNull();
  });

  it("shows no card for a plant kind with no batches", async () => {
    speciesPage(
      comparison({
        enough: false,
        on_heat: group(),
        no_heat: group(),
        left_out: { part: 0, not_known: 0, not_counted: 0 },
      }),
    );
    await screen.findByRole("heading", { name: "Habanero" });
    expect(screen.queryByRole("region", { name: S.compare.title("Habanero") })).toBeNull();
  });
});

const heatTask = {
  id: "dddddddd-dddd-4ddd-8ddd-ddddddddddd1",
  scope: { type: "vessel", id: VESSEL_ID, name: "Tomato tray" },
  kind: "custom",
  text: "Take off heat",
  due: "2026-12-22",
  state: "due",
  late_days: 0,
  hint: "10 of 12 tomato seeds are up",
  litres: null,
  source: "heat",
  settling: null,
};
const LOG_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";

function todayPage(places: unknown[] = []) {
  let done = false;
  return mockApi({
    "GET /api/tasks": () => (done ? [] : [heatTask]),
    [`POST /api/tasks/${heatTask.id}/done`]: () => {
      done = true;
      return { maintenance_id: LOG_ID, warms: [matWarms("Seed mat", EQUIPMENT_ID, places)] };
    },
    [`POST /api/tasks/${heatTask.id}/skip`]: {},
    [`DELETE /api/maintenance/${LOG_ID}`]: undefined,
    "GET /api/settings": settingsFixture(),
    "GET /api/locations": [ROOM],
  });
}

const showToday = () => renderAt(<Today />, { path: "/", url: "/" });

describe("Today: Take off heat", () => {
  it("shows the tray and the sprout count, and one tap says what the mat warms now, with Undo", async () => {
    const user = userEvent.setup();
    const calls = todayPage();
    showToday();
    expect(await screen.findByText(/10 of 12 tomato seeds are up/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Tomato tray" })).toHaveAttribute("href", `/vessels/${VESSEL_ID}`);
    await user.click(screen.getByRole("button", { name: strings.today.done("Take off heat · Tomato tray") }));
    const toast = await screen.findByText("Off heat. Seed mat warms nothing now.");
    await user.click(within(toast.parentElement!).getByRole("button", { name: strings.actions.undo }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
  });

  it("tapping the row does it too, and names what stays warm", async () => {
    const user = userEvent.setup();
    todayPage([{ ...place, id: PEPPER_ID, name: "Pepper tray" }]);
    showToday();
    await user.click(await screen.findByRole("button", { name: "Take off heat · Tomato tray" }));
    expect(await screen.findByText("Off heat. Seed mat now warms Pepper tray.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends the tap at once, asking nothing about the tray first", async () => {
    const user = userEvent.setup();
    const calls = todayPage();
    showToday();
    await user.click(await screen.findByRole("button", { name: "Take off heat · Tomato tray" }));
    await screen.findByText("Off heat. Seed mat warms nothing now.");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(calls.some((c) => c.path.endsWith("/heat"))).toBe(false);
  });

  it("can be skipped like any task", async () => {
    const user = userEvent.setup();
    const calls = todayPage();
    showToday();
    await user.click(await screen.findByRole("button", { name: strings.today.more }));
    await user.click(screen.getByRole("button", { name: strings.today.skip }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/skip"))).toBe(true));
  });
});

describe("Plant kind: After sprouting", () => {
  const edit = async (user: ReturnType<typeof userEvent.setup>, kind: Record<string, unknown>) => {
    const calls = mockApi({
      "GET /api/species/capsicum-chinense": kind,
      "GET /api/species/capsicum-chinense/heat": comparison(),
      "PUT /api/species/capsicum-chinense": kind,
      "PATCH /api/species/capsicum-chinense": kind,
      "GET /api/settings": settingsFixture(),
      "GET /api/market-prices": [],
    });
    renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
    await user.click(await screen.findByRole("button", { name: strings.actions.edit }));
    const sheet = screen.getByRole("dialog");
    return { calls, sheet, field: within(sheet).getByRole("group", { name: S.after.label }) };
  };
  const saved = (calls: { method: string; path: string; body: unknown }[]) =>
    calls.find((c) => c.method !== "GET" && c.path.startsWith("/api/species/"))?.body;

  it("starts with no answer and saves Keep warm", async () => {
    const user = userEvent.setup();
    const { calls, sheet, field } = await edit(user, species[0] as never);
    for (const b of within(field).getAllByRole("button")) expect(b).toHaveAttribute("aria-pressed", "false");
    expect(within(sheet).getByText(`${S.after.help} ${S.after.unset}`)).toBeInTheDocument();
    await user.click(within(field).getByRole("button", { name: S.after.keep }));
    await user.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(saved(calls)).toMatchObject({ after_sprouting: "keep_warm" }));
  });

  it("shows the stored answer", async () => {
    const user = userEvent.setup();
    const { field } = await edit(user, { ...species[0], after_sprouting: "off_heat" });
    expect(within(field).getByRole("button", { name: S.after.off })).toHaveAttribute("aria-pressed", "true");
  });
});
