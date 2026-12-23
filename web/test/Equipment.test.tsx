import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Equipment } from "../src/pages/Equipment";
import { Room } from "../src/pages/Room";
import { System } from "../src/pages/System";
import { Vessel } from "../src/pages/Vessel";
import { strings } from "../src/strings";
import {
  AREA_ID,
  AREA2_ID,
  affects,
  area,
  EQUIPMENT_ID,
  equipment,
  plant,
  ROOM,
  SYS_ID,
  system,
  tool,
  VESSEL_ID,
  vessel,
} from "./fixtures";
import { setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

const S = strings.gear.equipment;
const PUMP_ID = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const FAN_ID = "cccccccc-cccc-4ccc-8ccc-ccccccccccc3";
const OLD_ID = "cccccccc-cccc-4ccc-8ccc-ccccccccccc4";
const RACK = { id: "rrrrrrrr-rrrr-4rrr-8rrr-rrrrrrrrrrrr", location_id: ROOM.id, name: "Shelf rack" };

afterEach(() => {
  setWide(false);
});

const lights = equipment({ serves: [{ type: "system", id: SYS_ID, name: "DWC tote A" }] });
const pump = equipment({
  id: PUMP_ID,
  kind: "air_pump",
  name: "Air pump",
  watts: 3,
  hours_per_day: 24,
  serves: [{ type: "system", id: SYS_ID, name: "DWC tote A" }],
});
const fan = equipment({
  id: FAN_ID,
  kind: "fan",
  name: "Clip fan",
  watts: 10,
  hours_per_day: 16,
  rack_id: RACK.id,
  rack_name: RACK.name,
  whole_room: true,
});
const manual = equipment({
  id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc5",
  name: "Timer",
  kind: "other",
  power: "none",
  watts: null,
  hours_per_day: null,
});
const old = equipment({
  id: OLD_ID,
  name: "Old lamp",
  watts: 60,
  status: "retired",
  retired_at: "2026-11-20T00:00:00Z",
});

/** Each listed equipment also answers on its own page (GET /api/equipment/:id). */
const withDetails = (routes: Record<string, unknown>) => {
  const list = routes["GET /api/equipment"];
  if (!Array.isArray(list)) return routes;
  const more = Object.fromEntries(
    list.map((e: { id: string }) => [
      `GET /api/equipment/${e.id}`,
      { reaches: equipment().reaches, ...e, month_cost_minor: null, month_kwh: null, readings: [] },
    ]),
  );
  return { ...more, ...routes };
};
const roomApi = (extra: Record<string, unknown> = {}) =>
  mockApi(
    withDetails({
      [`GET /api/locations/${ROOM.id}`]: ROOM,
      "GET /api/locations": [ROOM],
      "GET /api/racks": [RACK],
      "GET /api/systems": [system()],
      "GET /api/vessels": [vessel()],
      "GET /api/plants": [],
      "GET /api/areas": [],
      "GET /api/equipment": [lights, pump, fan, manual, old],
      ...extra,
    }),
  );
/** The reach picker's ticks (a light's Beside list can name the same things). */
const picks = (sheet: HTMLElement) => within(within(sheet).getByRole("group", { name: S.reachPicked }));
const room = () =>
  renderAt(<Room />, {
    path: "/places/:locationId",
    url: `/places/${ROOM.id}`,
    more: [{ path: "/equipment/:id", element: <Equipment /> }],
  });
/** Opens a row (its page), then Edit: the sheet. */
const editRow = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  await user.click(await screen.findByRole("link", { name }));
  await user.click(await screen.findByRole("button", { name: strings.actions.edit }));
  return screen.findByRole("dialog");
};

describe("Equipment on the room page", () => {
  it("lists each thing with its power, what it serves and the rack, and totals only active powered ones", async () => {
    roomApi();
    room();
    expect(await screen.findByText("45 W · 16 h/day")).toBeInTheDocument();
    expect(screen.getByText("3 W · 24 h/day")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /LED panel/ })).toHaveTextContent("DWC tote A");
    expect(screen.getByRole("link", { name: /Clip fan/ })).toHaveTextContent(
      `${S.reachWords.wholeRoom} · ${S.onRack(RACK.name)}`,
    );
    expect(screen.getByRole("link", { name: /Timer/ })).toHaveTextContent(S.noPower);
    // 45 + 3 + 10 = 58; the timer uses no power and the old lamp has stopped.
    expect(screen.getByText("3 devices · 58 W")).toBeInTheDocument();
    // The total sits beside the name, the way an area's count does; Add equipment ends the row on its own.
    const name = screen.getByRole("heading", { name: S.card }).parentElement as HTMLElement;
    expect(name).toHaveTextContent(`${S.card}3 devices · 58 W`);
    expect(name.nextElementSibling).toBe(screen.getByRole("button", { name: S.add }));
    expect(screen.getByText(S.stopped(1))).toBeInTheDocument();
  });

  it("rows add only the set parts: level and times, speed, set point and the heater's probe", async () => {
    const probeAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
    roomApi({
      "GET /api/equipment": [
        equipment({
          level: 20,
          level_max: 100,
          on_at: "06:00",
          off_at: "22:00",
          serves: [],
          watts: 200,
          used_watts: 40,
        }),
        equipment({ id: PUMP_ID, kind: "fan", name: "Clip fan", watts: 10, level: 1, level_max: 4, whole_room: true }),
        equipment({
          id: FAN_ID,
          kind: "heater",
          name: "Heat mat",
          watts: 20,
          setpoint_c: 27,
          latest_probe: { value: 25.5, time: probeAt },
        }),
        equipment({ id: OLD_ID, kind: "heater", name: "Old mat", watts: 20, setpoint_c: 25 }),
        manual,
      ],
    });
    room();
    const row = async (name: RegExp) => (await screen.findByRole("link", { name })).textContent ?? "";
    expect(await row(/LED panel/)).toContain("Light · 20 % · 06:00–22:00");
    // The side counts what it really uses, not the typed full power.
    expect(await row(/LED panel/)).toContain("≈ 40 W");
    expect(await row(/Clip fan/)).toContain("Speed 1 of 4");
    expect(await row(/Heat mat/)).toContain("Set 27 °C · 25.5 °C 2 h ago");
    expect(await row(/Old mat/)).toContain("Set 25 °C");
    expect(await row(/Old mat/)).not.toContain("°C 2");
    // Nothing set, nothing added.
    expect(await row(/Timer/)).toBe(`Timer${"Other · Reaches nothing yet"}${S.noPower}`);
  });

  it("shows a pre-areas answer restored from the phone's cache, and opens it to edit", async () => {
    const user = userEvent.setup();
    const { beside: _b, reaches: _r, whole_room: _w, ...old } = lights;
    roomApi({ "GET /api/equipment": [old] });
    room();
    expect(await screen.findByRole("link", { name: /LED panel/ })).toHaveTextContent("DWC tote A");
    await editRow(user, /LED panel/);
    expect(await screen.findByRole("dialog", { name: S.editTitle })).toBeInTheDocument();
  });

  it("on the phone the equipment card follows the free-standing panel, before vessels", async () => {
    setWide(false);
    roomApi();
    room();
    const free = await screen.findByRole("region", { name: strings.places.freeStanding });
    const eq = await screen.findByRole("heading", { name: S.card });
    const vessels = await screen.findByRole("region", { name: strings.places.vessels });
    const comesBefore = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(comesBefore(free, eq)).toBe(true);
    expect(comesBefore(eq, vessels)).toBe(true);
  });

  it("a room with only equipment explains instead of offering delete", async () => {
    roomApi({ "GET /api/systems": [], "GET /api/vessels": [], "GET /api/racks": [], "GET /api/equipment": [old] });
    room();
    expect(await screen.findByText(strings.places.deleteRoomBlocked)).toBeInTheDocument();
    expect(strings.places.deleteRoomBlocked).toMatch(/equipment/i);
    expect(screen.queryByRole("button", { name: strings.places.deleteRoom })).toBeNull();
  });

  it("adds equipment: name, kind, watts, hours and what it serves", async () => {
    const user = userEvent.setup();
    const calls = roomApi({ "POST /api/equipment": equipment() });
    room();
    await user.click(await screen.findByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    await user.type(within(sheet).getByLabelText(S.name), "Grow light");
    await user.selectOptions(within(sheet).getByLabelText(S.kind), "light");
    await user.click(picks(sheet).getByRole("checkbox", { name: "DWC tote A" }));
    await user.click(picks(sheet).getByRole("checkbox", { name: "Cube tray" }));
    // Plain number boxes, side by side (big steppers overflowed on a phone).
    const watts = within(sheet).getByRole("textbox", { name: S.wattsField });
    const hours = within(sheet).getByRole("textbox", { name: S.hoursField });
    expect(watts).toHaveAttribute("inputmode", "decimal");
    expect(hours.closest(".gear-two")).toBe(watts.closest(".gear-two"));
    expect(within(sheet).getByText("W")).toBeInTheDocument();
    expect(within(sheet).getByText("h/day")).toBeInTheDocument();
    await user.type(watts, "45");
    await user.type(hours, "16,5");
    await user.click(within(sheet).getByRole("button", { name: S.addConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const body = calls.find((c) => c.method === "POST")!.body as Record<string, unknown>;
    expect(body).toMatchObject({
      location_id: ROOM.id,
      name: "Grow light",
      kind: "light",
      power: "fixed",
      watts: 45,
      hours_per_day: 16.5,
      serves: [
        { type: "system", id: SYS_ID },
        { type: "vessel", id: VESSEL_ID },
      ],
    });
  });

  it("shows five fields first; price, date, notes and the rest sit in a closed More", async () => {
    const user = userEvent.setup();
    roomApi();
    room();
    await user.click(await screen.findByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    const more = within(sheet).getByText(S.more).closest("details")!;
    expect(more).not.toHaveAttribute("open");
    expect(more).toHaveTextContent(S.moreSummaryLight);
    for (const label of [strings.costs.price.label, S.since, S.notes, S.rack])
      expect(within(more).getByLabelText(label)).toBeInTheDocument();
    // Name, kind, watts and hours are out in the open.
    for (const label of [S.name, S.kind, S.wattsField, S.hoursField])
      expect(more.contains(within(sheet).getByLabelText(label))).toBe(false);
    await user.selectOptions(within(sheet).getByLabelText(S.kind), "fan");
    expect(more).toHaveTextContent(S.moreSummary);
    expect(more).not.toHaveTextContent(S.moreSummaryLight);
  });

  it("Equipment sheet offers Camera and Tool among the kinds", async () => {
    const user = userEvent.setup();
    roomApi();
    room();
    await user.click(await screen.findByRole("button", { name: S.add }));
    const options = within(within(screen.getByRole("dialog")).getByLabelText(S.kind)).getAllByRole("option");
    expect(options).toHaveLength(8);
    expect(options[5]).toHaveTextContent("Camera");
    expect(options[6]).toHaveTextContent("Tool");
  });

  it("choosing Tool hides power, level and schedule and what it reaches", async () => {
    const user = userEvent.setup();
    roomApi();
    room();
    await user.click(await screen.findByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByLabelText(S.wattsField)).toBeInTheDocument();
    expect(within(sheet).getByText(S.reachField)).toBeInTheDocument();
    await user.selectOptions(within(sheet).getByLabelText(S.kind), "tool");
    for (const label of [S.wattsField, S.hoursField]) expect(within(sheet).queryByLabelText(label)).toBeNull();
    expect(within(sheet).queryByText(S.reachField)).toBeNull();
    expect(within(sheet).queryByRole("group", { name: S.reachPicked })).toBeNull();
    expect(within(sheet).queryByText(S.powerFold)).toBeNull();
    expect(within(sheet).queryByText(S.level.title)).toBeNull();
    // The notes, price and date stay.
    expect(within(sheet).getByLabelText(S.notes)).toBeInTheDocument();
  });

  it("saving a tool sends power none and no reach", async () => {
    const user = userEvent.setup();
    const calls = roomApi({ "POST /api/equipment": tool() });
    room();
    await user.click(await screen.findByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    await user.type(within(sheet).getByLabelText(S.name), "pH pen");
    await user.selectOptions(within(sheet).getByLabelText(S.kind), "tool");
    await user.click(within(sheet).getByRole("button", { name: S.addConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const body = calls.find((c) => c.method === "POST")!.body as Record<string, unknown>;
    expect(body).toMatchObject({ name: "pH pen", kind: "tool", power: "none", serves: [] });
    expect(body.whole_room).toBeUndefined();
    expect(body).not.toHaveProperty("watts");
    expect(body).not.toHaveProperty("hours_per_day");
  });

  it("switching a kind away from Tool brings the fields back as they were", async () => {
    const user = userEvent.setup();
    roomApi();
    room();
    await user.click(await screen.findByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    await user.selectOptions(within(sheet).getByLabelText(S.kind), "light");
    await user.type(within(sheet).getByLabelText(S.wattsField), "45");
    await user.click(picks(sheet).getByRole("checkbox", { name: "DWC tote A" }));
    await user.selectOptions(within(sheet).getByLabelText(S.kind), "tool");
    await user.selectOptions(within(sheet).getByLabelText(S.kind), "light");
    expect(within(sheet).getByLabelText(S.wattsField)).toHaveValue("45");
    expect(picks(sheet).getByRole("checkbox", { name: "DWC tote A" })).toBeChecked();
  });

  it("turning a light into a tool drops its power and reach in the same patch", async () => {
    const user = userEvent.setup();
    const calls = roomApi({ [`PATCH /api/equipment/${EQUIPMENT_ID}`]: tool() });
    room();
    const sheet = await editRow(user, /LED panel/);
    await user.selectOptions(within(sheet).getByLabelText(S.kind), "tool");
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")!.body).toMatchObject({
      kind: "tool",
      power: "none",
      watts: null,
      hours_per_day: null,
      whole_room: false,
      serves: [],
    });
  });

  it("a tool's row shows its kind and no watts", async () => {
    roomApi({ "GET /api/equipment": [tool()] });
    room();
    const row = await screen.findByRole("link", { name: /pH pen/ });
    expect(row).toHaveTextContent("Tool");
    expect(row).not.toHaveTextContent(S.noPower);
    expect(row).not.toHaveTextContent(S.reachWords.nothing);
    expect(row).not.toHaveTextContent(/\bW\b/);
  });

  it("opens More on its own when the equipment has notes", async () => {
    const user = userEvent.setup();
    roomApi({ "GET /api/equipment": [equipment({ notes: "Hung from the rail" })] });
    room();
    await editRow(user, /LED panel/);
    expect(within(screen.getByRole("dialog")).getByText(S.more).closest("details")).toHaveAttribute("open");
  });

  it("watts must be above 0 and hours between 0 and 24", async () => {
    const user = userEvent.setup();
    roomApi();
    room();
    await user.click(await screen.findByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    await user.type(within(sheet).getByLabelText(S.name), "Lamp");
    const save = within(sheet).getByRole("button", { name: S.addConfirm });
    const watts = within(sheet).getByRole("textbox", { name: S.wattsField });
    const hours = within(sheet).getByRole("textbox", { name: S.hoursField });
    for (const [w, h, okay] of [
      ["0", "", false],
      ["abc", "", false],
      ["20", "25", false],
      ["20", "0", false],
      ["20", "24", true],
      ["", "", true],
    ] as const) {
      await user.clear(watts);
      if (w) await user.type(watts, w);
      await user.clear(hours);
      if (h) await user.type(hours, h);
      if (okay) expect(save).toBeEnabled();
      else expect(save).toBeDisabled();
      // The reason is said next to the field, not only a disabled Save.
      const wattsBad = w !== "" && !(Number(w) > 0);
      const hoursBad = h !== "" && !(Number(h) > 0 && Number(h) <= 24);
      if (wattsBad) expect(watts).toHaveAttribute("aria-invalid", "true");
      else expect(watts).not.toHaveAttribute("aria-invalid");
      if (hoursBad) expect(within(sheet).getByText(S.hoursBad)).toBeInTheDocument();
      else expect(within(sheet).queryByText(S.hoursBad)).toBeNull();
      if (wattsBad) expect(within(sheet).getByText(S.wattsBad)).toBeInTheDocument();
    }
  });

  it("moving to another room sends location_id, clears the rack and what it served", async () => {
    const user = userEvent.setup();
    const ATTIC = { ...ROOM, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9", name: "Attic" };
    const calls = roomApi({
      "GET /api/locations": [ROOM, ATTIC],
      [`PATCH /api/equipment/${FAN_ID}`]: fan,
      [`PATCH /api/equipment/${EQUIPMENT_ID}`]: lights,
    });
    room();
    await editRow(user, /Clip fan/);
    const sheet = screen.getByRole("dialog");
    await user.click(within(sheet).getByText(S.more));
    const pick = await within(sheet).findByRole("combobox", { name: S.room });
    expect(pick).toHaveValue(ROOM.id);
    await user.selectOptions(pick, ATTIC.id);
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ location_id: ATTIC.id, rack_id: null });
  });

  it("doesn't use power: hides watts and hours and posts power none", async () => {
    const user = userEvent.setup();
    const calls = roomApi({ "POST /api/equipment": equipment() });
    room();
    await user.click(await screen.findByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByLabelText(S.wattsField)).toBeInTheDocument();
    await user.type(within(sheet).getByLabelText(S.name), "Timer");
    await user.click(within(sheet).getByText(S.more));
    await user.click(within(sheet).getByRole("button", { name: S.powerNone }));
    expect(within(sheet).queryByLabelText(S.wattsField)).toBeNull();
    expect(within(sheet).queryByLabelText(S.hoursField)).toBeNull();
    await user.click(within(sheet).getByRole("button", { name: S.addConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const body = calls.find((c) => c.method === "POST")!.body as Record<string, unknown>;
    expect(body.power).toBe("none");
    expect(body).not.toHaveProperty("watts");
    expect(body).not.toHaveProperty("hours_per_day");
  });

  it("shows the server's reason when a save is refused", async () => {
    const user = userEvent.setup();
    roomApi({ "POST /api/equipment": httpError(400, "A retired system can't be served", "invalid_input") });
    room();
    await user.click(await screen.findByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    await user.type(within(sheet).getByLabelText(S.name), "Lamp");
    await user.click(within(sheet).getByRole("button", { name: S.addConfirm }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent("A retired system can't be served");
  });

  it("editing posts only what changed; stopping and deleting are there, and delete asks once", async () => {
    const user = userEvent.setup();
    const calls = roomApi({
      [`PATCH /api/equipment/${EQUIPMENT_ID}`]: lights,
      [`POST /api/equipment/${EQUIPMENT_ID}/retire`]: old,
      [`DELETE /api/equipment/${EQUIPMENT_ID}`]: undefined,
    });
    room();
    await editRow(user, /LED panel/);
    const sheet = screen.getByRole("dialog");
    expect(picks(sheet).getByRole("checkbox", { name: "DWC tote A" })).toBeChecked();
    const name = within(sheet).getByLabelText(S.name);
    await user.clear(name);
    await user.type(name, "Big panel");
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ name: "Big panel" });
  });

  it("delete asks once, then deletes", async () => {
    const user = userEvent.setup();
    const calls = roomApi({ [`DELETE /api/equipment/${EQUIPMENT_ID}`]: undefined });
    room();
    await editRow(user, /LED panel/);
    const sheet = screen.getByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: S.delete }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await user.click(within(sheet).getByRole("button", { name: S.deleteConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
  });

  it("delete says how many readings go with it", async () => {
    const user = userEvent.setup();
    roomApi({ "GET /api/equipment": [{ ...lights, reading_count: 1 }] });
    room();
    await editRow(user, /LED panel/);
    const sheet = screen.getByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: S.delete }));
    expect(within(sheet).getByText(/Its 1 reading goes too\./)).toBeInTheDocument();
  });

  it("stopping and using it again", async () => {
    const user = userEvent.setup();
    const calls = roomApi({
      [`POST /api/equipment/${EQUIPMENT_ID}/retire`]: old,
      [`POST /api/equipment/${OLD_ID}/restore`]: lights,
    });
    room();
    await editRow(user, /LED panel/);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: S.stop }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/retire"))).toBe(true));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("a stopped one's page offers Using it again", async () => {
    const user = userEvent.setup();
    const calls = roomApi({ [`POST /api/equipment/${OLD_ID}/restore`]: lights });
    room();
    await user.click(await screen.findByText(S.stopped(1)));
    await user.click(await screen.findByRole("link", { name: /Old lamp/ }));
    await user.click(await screen.findByRole("button", { name: S.restore }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/restore"))).toBe(true));
  });
});

describe("Equipment row lead", () => {
  it("an equipment row leads with its newest photo", async () => {
    roomApi({ "GET /api/equipment": [{ ...lights, photo_thumb: "/api/photos/x/thumb" }, pump] });
    room();
    const row = await screen.findByRole("link", { name: /LED panel/ });
    expect(within(row).getByRole("img", { name: "LED panel" })).toHaveAttribute("src", "/api/photos/x/thumb");
  });

  it("an equipment row without a photo leads with its kind icon", async () => {
    roomApi({ "GET /api/equipment": [lights, pump] });
    room();
    const row = await screen.findByRole("link", { name: /LED panel/ });
    expect(within(row).queryByRole("img")).toBeNull();
    expect(row.querySelector(".plant-icon svg")).not.toBeNull();
  });

  it("every equipment row keeps its title on one axis", async () => {
    roomApi({ "GET /api/equipment": [{ ...lights, photo_thumb: "/api/photos/x/thumb" }, pump, fan, manual] });
    room();
    await screen.findByRole("link", { name: /LED panel/ });
    for (const name of [/LED panel/, /Air pump/, /Clip fan/, /Timer/])
      expect(screen.getByRole("link", { name }).querySelector(":scope > .plant-icon")).not.toBeNull();
  });
});

describe("Equipment on system and vessel pages", () => {
  const sys = (extra: Record<string, unknown> = {}) => {
    const calls = mockApi({
      [`GET /api/systems/${SYS_ID}`]: system(),
      [`GET /api/locations/${ROOM.id}`]: ROOM,
      "GET /api/locations": [ROOM],
      "GET /api/species": [],
      "GET /api/plants": [],
      "GET /api/racks": [],
      "GET /api/areas": [],
      "GET /api/systems": [system()],
      "GET /api/vessels": [],
      "GET /api/equipment": [lights, pump],
      "GET /api/affects": [
        affects(),
        affects({
          equipment: { ...affects().equipment, id: PUMP_ID, name: "Air pump", kind: "air_pump", watts: 3 },
          via: "system",
          via_name: "DWC tote A",
        }),
      ],
      "POST /api/equipment": equipment(),
      ...extra,
    });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });
    return calls;
  };

  it("adding from a system page pre-ticks that system in the posted serves", async () => {
    const user = userEvent.setup();
    const calls = sys();
    await user.click(await screen.findByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    expect(picks(sheet).getByRole("checkbox", { name: "DWC tote A" })).toBeChecked();
    await user.type(within(sheet).getByLabelText(S.name), "Extra light");
    await user.click(within(sheet).getByRole("button", { name: S.addConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({
      location_id: ROOM.id,
      serves: [{ type: "system", id: SYS_ID }],
    });
  });

  it("a retired system keeps showing what reached it but can't add", async () => {
    mockApi({
      [`GET /api/systems/${SYS_ID}`]: system({ status: "retired", retired_at: "2026-11-01T00:00:00Z" }),
      [`GET /api/locations/${ROOM.id}`]: ROOM,
      "GET /api/species": [],
      "GET /api/plants": [],
      "GET /api/areas": [],
      "GET /api/equipment": [lights],
      "GET /api/affects": [affects()],
    });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });
    expect(await screen.findByText("LED panel")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: S.add })).toBeNull();
  });

  it("the vessel page lists what reaches it and pre-ticks the vessel", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
      "GET /api/batches": [],
      "GET /api/plants": [],
      "GET /api/species": [],
      "GET /api/locations": [ROOM],
      "GET /api/systems": [],
      "GET /api/vessels": [vessel()],
      "GET /api/racks": [],
      "GET /api/areas": [],
      "GET /api/equipment": [fan],
      "GET /api/affects": [
        affects({
          equipment: { ...affects().equipment, id: FAN_ID, name: "Clip fan", kind: "fan" },
          via: "room",
          via_name: ROOM.name,
        }),
      ],
      "POST /api/equipment": equipment(),
    });
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    expect(await screen.findByRole("link", { name: /Clip fan/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    // The room is the sheet's sub line, as on the room and system pages.
    expect(within(sheet).getByText(ROOM.name)).toBeInTheDocument();
    expect(picks(sheet).getByRole("checkbox", { name: "Cube tray" })).toBeChecked();
    await user.type(within(sheet).getByLabelText(S.name), "Heat mat");
    await user.click(within(sheet).getByRole("button", { name: S.addConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({
      serves: [{ type: "vessel", id: VESSEL_ID }],
    });
  });

  it("serves plants that sit in this room's vessels", async () => {
    const user = userEvent.setup();
    const inTray = plant({
      id: "66666666-6666-4666-8666-666666666666",
      name: "Basil",
      placement: {
        type: "vessel",
        vessel_id: VESSEL_ID,
        vessel_name: "Cube tray",
        location_id: ROOM.id,
        since: "2026-11-01T00:00:00Z",
      },
    });
    const inSystem = plant();
    roomApi({ "GET /api/plants": [inTray, inSystem] });
    room();
    await user.click(await screen.findByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    expect(await within(sheet).findByRole("checkbox", { name: "Basil" })).toBeInTheDocument();
    expect(within(sheet).queryByRole("checkbox", { name: "Habanero 1" })).toBeNull();
  });

  it("only offers live things: no retired system, archived vessel or dead plant", async () => {
    const user = userEvent.setup();
    const inTray = (name: string, status: string) =>
      plant({
        id: `66666666-6666-4666-8666-${name.length.toString().padStart(12, "0")}`,
        name,
        status,
        placement: {
          type: "vessel",
          vessel_id: VESSEL_ID,
          vessel_name: "Cube tray",
          location_id: ROOM.id,
          since: "2026-11-01T00:00:00Z",
        },
      });
    roomApi({
      "GET /api/systems": [
        system(),
        system({ id: "22222222-2222-4222-8222-222222222299", name: "Old tote", status: "retired" }),
      ],
      "GET /api/vessels": [
        vessel(),
        vessel({ id: "55555555-5555-4555-8555-555555555599", name: "Old tray", status: "archived" }),
      ],
      "GET /api/plants": [inTray("Basil", "alive"), inTray("Mint", "dead")],
    });
    room();
    await user.click(await screen.findByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    expect(await within(sheet).findByRole("checkbox", { name: "Basil" })).toBeInTheDocument();
    for (const gone of ["Old tote", "Old tray", "Mint"])
      expect(within(sheet).queryByRole("checkbox", { name: gone })).toBeNull();
  });

  it("on a wide screen the room has two columns: places on the left, equipment on the right", async () => {
    setWide(true);
    roomApi();
    const { container } = room();
    expect(await screen.findByRole("link", { name: /LED panel/ })).toBeInTheDocument();
    const cols = container.querySelector(".room-cols")!;
    expect(cols.children).toHaveLength(2);
    expect(within(cols.children[0] as HTMLElement).getByText(strings.places.freeStanding)).toBeInTheDocument();
    expect(within(cols.children[1] as HTMLElement).getByText(S.card)).toBeInTheDocument();
  });
});

describe("The reach picker and Beside", () => {
  const shelf = area({ systems: 1, vessels: 1 });
  const sill = area({ id: AREA2_ID, name: "Windowsill", kind: "windowsill", sort: 1, systems: 0, vessels: 0 });
  const onShelf = { area_id: AREA_ID, area_name: "Grow shelf" };
  const BASIL_ID = "66666666-6666-4666-8666-666666666666";
  const basil = plant({
    id: BASIL_ID,
    name: "Basil",
    placement: {
      type: "vessel",
      vessel_id: VESSEL_ID,
      vessel_name: "Cube tray",
      location_id: ROOM.id,
      ...onShelf,
      since: "2026-11-01T00:00:00Z",
    },
  });
  const areaApi = (extra: Record<string, unknown> = {}) =>
    roomApi({
      "GET /api/areas": [shelf, sill],
      "GET /api/systems": [system(onShelf)],
      "GET /api/vessels": [vessel(onShelf)],
      "GET /api/plants": [basil],
      "POST /api/equipment": equipment(),
      [`PATCH /api/equipment/${EQUIPMENT_ID}`]: equipment(),
      ...extra,
    });
  const lamp = (over: Record<string, unknown> = {}) =>
    equipment({ serves: [{ type: "area", id: AREA_ID, name: "Grow shelf" }], ...over });
  const post = (calls: { method: string; body: unknown }[]) => calls.find((c) => c.method === "POST")!.body;
  const patchOf = (calls: { method: string; body: unknown }[]) => calls.find((c) => c.method === "PATCH")!.body;
  async function openAdd() {
    const user = userEvent.setup();
    room();
    await user.click(await screen.findByRole("button", { name: S.add }));
    return { user, sheet: screen.getByRole("dialog") };
  }
  async function openEdit(name: RegExp) {
    const user = userEvent.setup();
    room();
    return { user, sheet: await editRow(user, name) };
  }
  const pressed = (sheet: HTMLElement, name: string) =>
    within(sheet).getByRole("button", { name }).getAttribute("aria-pressed");

  it("a new fan starts on The whole room and posts whole_room without serves", async () => {
    const calls = areaApi();
    const { user, sheet } = await openAdd();
    await user.type(within(sheet).getByLabelText(S.name), "Room fan");
    await user.selectOptions(within(sheet).getByLabelText(S.kind), "fan");
    expect(pressed(sheet, S.reachWhole)).toBe("true");
    expect(within(sheet).getByText(S.wholeRoomNote(ROOM.name))).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: S.addConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(post(calls)).toMatchObject({ kind: "fan", whole_room: true });
    expect(post(calls)).not.toHaveProperty("serves");
  });

  it("a light starts on Picked places, and choosing sticks when the kind changes", async () => {
    areaApi();
    const { user, sheet } = await openAdd();
    expect(pressed(sheet, S.reachPicked)).toBe("true");
    await user.selectOptions(within(sheet).getByLabelText(S.kind), "fan");
    expect(pressed(sheet, S.reachWhole)).toBe("true");
    // Once the grower picks, the kind no longer decides.
    await user.click(within(sheet).getByRole("button", { name: S.reachPicked }));
    await user.selectOptions(within(sheet).getByLabelText(S.kind), "pump");
    await user.selectOptions(within(sheet).getByLabelText(S.kind), "fan");
    expect(pressed(sheet, S.reachPicked)).toBe("true");
  });

  it("ticking an area ticks and greys what stands there, and posts the area alone", async () => {
    const calls = areaApi();
    const { user, sheet } = await openAdd();
    await user.type(within(sheet).getByLabelText(S.name), "Shelf light");
    const reach = picks(sheet);
    await user.click(reach.getByRole("checkbox", { name: "Grow shelf" }));
    expect(reach.getByText(strings.areas.follows(2))).toBeInTheDocument();
    await user.click(reach.getByText(S.singles));
    const tray = await reach.findByRole("checkbox", { name: "Cube tray" });
    expect(tray).toBeChecked();
    expect(tray).toBeDisabled();
    expect(reach.getByRole("checkbox", { name: "DWC tote A" })).toBeDisabled();
    expect(reach.getByText(S.throughArea("Grow shelf"))).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: S.addConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect((post(calls) as { serves: unknown }).serves).toEqual([{ type: "area", id: AREA_ID }]);
  });

  it("editing a whole-room fan to Picked places with nothing ticked patches the flag and an empty set", async () => {
    const calls = areaApi({ "GET /api/equipment": [fan] });
    const { user, sheet } = await openEdit(/Clip fan/);
    expect(pressed(sheet, S.reachWhole)).toBe("true");
    await user.click(within(sheet).getByRole("button", { name: S.reachPicked }));
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(patchOf(calls)).toEqual({ whole_room: false, serves: [] });
  });

  it("a plant pick inside a vessel that is then ticked through its area is dropped from the save", async () => {
    const calls = areaApi();
    const { user, sheet } = await openAdd();
    await user.type(within(sheet).getByLabelText(S.name), "Lamp");
    const reach = picks(sheet);
    await user.click(reach.getByText(S.singles));
    await user.click(reach.getByRole("checkbox", { name: "Basil" }));
    expect(reach.getByText(S.singlesCount(1))).toBeInTheDocument();
    await user.click(reach.getByRole("checkbox", { name: "Grow shelf" }));
    await user.click(within(sheet).getByRole("button", { name: S.addConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect((post(calls) as { serves: unknown }).serves).toEqual([{ type: "area", id: AREA_ID }]);
  });

  it("opened from a vessel page the single-pots fold is open with that vessel ticked", async () => {
    const user = userEvent.setup();
    mockApi({
      [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
      "GET /api/batches": [],
      "GET /api/plants": [],
      "GET /api/species": [],
      "GET /api/locations": [ROOM],
      [`GET /api/locations/${ROOM.id}`]: ROOM,
      "GET /api/areas": [shelf],
      "GET /api/affects": [],
      "GET /api/systems": [],
      "GET /api/vessels": [vessel()],
      "GET /api/racks": [],
      "GET /api/equipment": [],
    });
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    await user.click(await screen.findByRole("button", { name: S.add }));
    const sheet = screen.getByRole("dialog");
    const fold = within(sheet).getByText(S.singles).closest("details")!;
    expect(fold).toHaveAttribute("open");
    expect(picks(sheet).getByRole("checkbox", { name: "Cube tray" })).toBeChecked();
  });

  it("a room without areas shows the plain list, no fold", async () => {
    roomApi();
    const { sheet } = await openAdd();
    expect(await picks(sheet).findByRole("checkbox", { name: "DWC tote A" })).toBeInTheDocument();
    expect(within(sheet).queryByText(S.singles)).toBeNull();
  });

  it("keeps a pick the room no longer offers under No longer here, and it can be unticked", async () => {
    const gone = { type: "system", id: "22222222-2222-4222-8222-222222222299", name: "Old tote" };
    const calls = areaApi({ "GET /api/equipment": [lamp({ serves: [gone] })] });
    const { user, sheet } = await openEdit(/LED panel/);
    const reach = picks(sheet);
    expect(reach.getByText(S.noLongerHere)).toBeInTheDocument();
    await user.click(reach.getByRole("checkbox", { name: "Old tote" }));
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(patchOf(calls)).toEqual({ whole_room: false, serves: [], beside: [] });
  });

  it("a light reaching Grow shelf lists its tray under Beside, and ticking it posts the tag", async () => {
    const calls = areaApi({ "GET /api/equipment": [lamp()] });
    const { user, sheet } = await openEdit(/LED panel/);
    await user.click(within(sheet).getByText(S.more));
    const beside = within(within(sheet).getByRole("group", { name: S.beside }));
    await user.click(beside.getByRole("checkbox", { name: "Cube tray" }));
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(patchOf(calls)).toEqual({ beside: [{ type: "vessel", id: VESSEL_ID }] });
  });

  it("with nothing reached, Beside says so", async () => {
    areaApi({ "GET /api/equipment": [lamp({ serves: [] })] });
    const { sheet } = await openEdit(/LED panel/);
    expect(within(within(sheet).getByRole("group", { name: S.beside })).getByText(S.besideNone)).toBeInTheDocument();
  });

  it("switching a tagged light to The whole room keeps the tag and still sends it", async () => {
    const tagged = lamp({ beside: [{ type: "vessel", id: VESSEL_ID }] });
    const calls = areaApi({ "GET /api/equipment": [tagged] });
    const { user, sheet } = await openEdit(/LED panel/);
    await user.click(within(sheet).getByRole("button", { name: S.reachWhole }));
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(patchOf(calls)).toEqual({ whole_room: true, beside: [{ type: "vessel", id: VESSEL_ID }] });
  });

  it("unticking the area drops that tray's tag from the patch", async () => {
    const tagged = lamp({ beside: [{ type: "vessel", id: VESSEL_ID }] });
    const calls = areaApi({ "GET /api/equipment": [tagged] });
    const { user, sheet } = await openEdit(/LED panel/);
    await user.click(picks(sheet).getByRole("checkbox", { name: "Grow shelf" }));
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(patchOf(calls)).toEqual({ whole_room: false, serves: [], beside: [] });
  });

  it("a fan never shows Beside and never sends it", async () => {
    const calls = areaApi({ "GET /api/equipment": [fan] });
    const { user, sheet } = await openEdit(/Clip fan/);
    await user.click(within(sheet).getByText(S.more));
    expect(within(sheet).queryByRole("group", { name: S.beside })).toBeNull();
    await user.click(within(sheet).getByRole("button", { name: S.reachPicked }));
    await user.click(picks(sheet).getByRole("checkbox", { name: "Grow shelf" }));
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(patchOf(calls)).toEqual({ whole_room: false, serves: [{ type: "area", id: AREA_ID }] });
  });

  it("a new light posts beside only when something is ticked", async () => {
    const calls = areaApi();
    const { user, sheet } = await openAdd();
    await user.type(within(sheet).getByLabelText(S.name), "Lamp");
    await user.click(picks(sheet).getByRole("checkbox", { name: "Grow shelf" }));
    await user.click(within(sheet).getByText(S.more));
    await user.click(
      within(within(sheet).getByRole("group", { name: S.beside })).getByRole("checkbox", { name: "Cube tray" }),
    );
    await user.click(within(sheet).getByRole("button", { name: S.addConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(post(calls)).toMatchObject({
      serves: [{ type: "area", id: AREA_ID }],
      beside: [{ type: "vessel", id: VESSEL_ID }],
    });
  });

  it("a new light with nothing beside sends no beside", async () => {
    const calls = areaApi();
    const { user, sheet } = await openAdd();
    await user.type(within(sheet).getByLabelText(S.name), "Lamp");
    await user.click(within(sheet).getByRole("button", { name: S.addConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(post(calls)).not.toHaveProperty("beside");
  });
});
