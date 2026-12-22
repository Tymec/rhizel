import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { shortDay } from "../src/components/care/careWords";
import { Equipment } from "../src/pages/Equipment";
import { Vessel } from "../src/pages/Vessel";
import { strings } from "../src/strings";
import { batch, EQUIPMENT_ID, equipment, ROOM, settingsFixture, species, VESSEL_ID, vessel } from "./fixtures";
import { setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

const S = strings.heat;
const PEPPER_ID = "99999999-9999-4999-8999-999999999999";
const JAR_ID = "99999999-9999-4999-8999-999999999998";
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
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual({ places: [{ type: "vessel", id: PEPPER_ID }] });
    expect(screen.getByRole("status")).toHaveTextContent(S.move.moved("Seed mat", ["Pepper tray"]));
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
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ places: [] }));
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
      }),
    );
  });

  it("a failed save keeps the sheet open and says why", async () => {
    const user = userEvent.setup();
    heaterPage(warms(), {}, { [`PUT /api/equipment/${EQUIPMENT_ID}/warms`]: httpError(500, "internal", "Broke") });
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
