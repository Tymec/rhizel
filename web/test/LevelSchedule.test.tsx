import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { levelBody, levelFrom, levelProblems } from "../src/components/gear/levelState";
import { Equipment } from "../src/pages/Equipment";
import { Room } from "../src/pages/Room";
import { strings } from "../src/strings";
import { equipment, ROOM } from "./fixtures";
import { mockApi, renderAt } from "./render";

const S = strings.gear.equipment;
const L = S.level;

const roomApi = (list: unknown[], extra: Record<string, unknown> = {}) =>
  mockApi({
    ...Object.fromEntries(
      (list as { id: string }[]).map((e) => [
        `GET /api/equipment/${e.id}`,
        { ...e, month_cost_minor: null, month_kwh: null, readings: [] },
      ]),
    ),
    [`GET /api/locations/${ROOM.id}`]: ROOM,
    "GET /api/locations": [ROOM],
    "GET /api/racks": [],
    "GET /api/systems": [],
    "GET /api/vessels": [],
    "GET /api/plants": [],
    "GET /api/areas": [],
    "GET /api/equipment": list,
    ...extra,
  });
const open = async (name: RegExp) => {
  const user = userEvent.setup();
  renderAt(<Room />, {
    path: "/places/:locationId",
    url: `/places/${ROOM.id}`,
    more: [{ path: "/equipment/:id", element: <Equipment /> }],
  });
  await user.click(await screen.findByRole("link", { name }));
  await user.click(await screen.findByRole("button", { name: strings.actions.edit }));
  return { user, sheet: await screen.findByRole("dialog") };
};
const fold = (sheet: HTMLElement) => within(sheet).queryByText(L.title)?.closest("details") ?? null;
const lamp = (over: Record<string, unknown> = {}) => equipment({ watts: 200, hours_per_day: 16, ...over });

describe("Level and schedule section", () => {
  it("is absent for a pump and for other kinds", async () => {
    roomApi([equipment({ kind: "pump", name: "Pump" })]);
    const { sheet } = await open(/Pump/);
    expect(fold(sheet)).toBeNull();
  });

  it("is closed by default for each kind, with a note of what is set", async () => {
    roomApi([
      lamp({ level: 20, level_max: 100, on_at: "06:00", off_at: "22:00", hours_per_day: 16 }),
      equipment({ id: "c2", kind: "heater", name: "Heat mat", setpoint_c: 27 }),
      equipment({ id: "c3", kind: "fan", name: "Clip fan", level: 1, level_max: 4 }),
    ]);
    const { sheet } = await open(/LED panel/);
    expect(fold(sheet)).toHaveTextContent("20 % · 06:00–22:00");
    expect(fold(sheet)).not.toHaveAttribute("open");
  });

  it("shows Not set for a light with nothing set, and the heater's and fan's words", async () => {
    roomApi([lamp(), equipment({ id: "c2", kind: "heater", name: "Heat mat", setpoint_c: 27 })]);
    const { sheet } = await open(/LED panel/);
    expect(fold(sheet)).toHaveTextContent(L.notSet);
  });

  it("a heater's note and range", async () => {
    roomApi([equipment({ id: "c2", kind: "heater", name: "Heat mat", setpoint_c: 27 })], {
      "PATCH /api/equipment/c2": equipment(),
    });
    const { user, sheet } = await open(/Heat mat/);
    expect(fold(sheet)).toHaveTextContent("Set 27 °C");
    const box = within(sheet).getByLabelText(L.thermostat);
    await user.clear(box);
    await user.type(box, "60");
    expect(within(sheet).getByText(L.setpointBad)).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: S.save })).toBeDisabled();
  });

  it("a fan's speed has bounds", async () => {
    roomApi([equipment({ id: "c3", kind: "fan", name: "Clip fan", watts: 10, level: 1, level_max: 4 })]);
    const { user, sheet } = await open(/Clip fan/);
    expect(fold(sheet)).toHaveTextContent("Speed 1 of 4");
    const speed = within(sheet).getByLabelText(L.speed);
    await user.clear(speed);
    await user.type(speed, "5");
    expect(within(sheet).getByText(L.speedBad)).toBeInTheDocument();
    const of = within(sheet).getByLabelText(L.speedOf);
    await user.clear(of);
    await user.type(of, "11");
    expect(within(sheet).getByText(L.speedOfBad)).toBeInTheDocument();
  });

  it("a light sends its level and times, and its hours read from the schedule", async () => {
    const calls = roomApi([lamp({ level: 20, level_max: 100 })], {
      "PATCH /api/equipment/cccccccc-cccc-4ccc-8ccc-cccccccccccc": equipment(),
    });
    const { user, sheet } = await open(/LED panel/);
    await user.click(within(sheet).getByRole("button", { name: L.setSchedule }));
    expect(within(sheet).getByLabelText(L.hours)).toHaveValue(L.hoursFromSchedule(16));
    const level = within(sheet).getByLabelText(L.dim, { selector: "input[type=text]" });
    await user.clear(level);
    await user.type(level, "30");
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({
      level: 30,
      on_at: "06:00",
      off_at: "22:00",
    });
  });

  it("clearing the level sends null", async () => {
    const calls = roomApi([lamp({ level: 20, level_max: 100 })], {
      "PATCH /api/equipment/cccccccc-cccc-4ccc-8ccc-cccccccccccc": equipment(),
    });
    const { user, sheet } = await open(/LED panel/);
    await user.clear(within(sheet).getByLabelText(L.dim, { selector: "input[type=text]" }));
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ level: null });
  });

  describe("the first-level question", () => {
    const patchKey = "PATCH /api/equipment/cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    it("appears only for gear with watts and no level yet, and Save waits for the answer", async () => {
      roomApi([lamp({ watts: 40 })]);
      const { user, sheet } = await open(/LED panel/);
      expect(within(sheet).queryByRole("group", { name: /what it uses now/ })).toBeNull();
      await user.type(within(sheet).getByLabelText(L.dim, { selector: "input[type=text]" }), "20");
      expect(within(sheet).getByRole("group", { name: L.questionTitle(40, "20 %") })).toBeInTheDocument();
      expect(within(sheet).getByRole("button", { name: S.save })).toBeDisabled();
    });

    it("Yes sends the watts scaled up to full power", async () => {
      const calls = roomApi([lamp({ watts: 40 })], { [patchKey]: equipment() });
      const { user, sheet } = await open(/LED panel/);
      await user.type(within(sheet).getByLabelText(L.dim, { selector: "input[type=text]" }), "20");
      await user.click(within(sheet).getByRole("button", { name: L.questionYes("20 %") }));
      expect(within(sheet).getByText(L.questionYesHint(200))).toBeInTheDocument();
      await user.click(within(sheet).getByRole("button", { name: S.save }));
      await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
      expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ level: 20, watts: 200 });
    });

    it("No sends the watts as they are", async () => {
      const calls = roomApi([lamp({ watts: 40 })], { [patchKey]: equipment() });
      const { user, sheet } = await open(/LED panel/);
      await user.type(within(sheet).getByLabelText(L.dim, { selector: "input[type=text]" }), "20");
      await user.click(within(sheet).getByRole("button", { name: L.questionNo(40) }));
      await user.click(within(sheet).getByRole("button", { name: S.save }));
      await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
      expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ level: 20, watts: 40 });
    });

    it("is not asked when the light already has a level", async () => {
      roomApi([lamp({ level: 20, level_max: 100 })]);
      const { user, sheet } = await open(/LED panel/);
      const box = within(sheet).getByLabelText(L.dim, { selector: "input[type=text]" });
      await user.clear(box);
      await user.type(box, "30");
      expect(within(sheet).queryByRole("group", { name: /what it uses now/ })).toBeNull();
    });
  });
});

describe("level helpers", () => {
  it("only sends what changed, and nulls what was cleared", () => {
    const was = levelFrom(equipment({ level: 20, level_max: 100, on_at: "06:00", off_at: "22:00" }) as never);
    expect(levelBody("light", was, was)).toEqual({});
    expect(levelBody("light", { ...was, onAt: "", offAt: "" }, was)).toEqual({ on_at: null, off_at: null });
    expect(levelBody("heater", { ...levelFrom(), setpoint: "27" }, null)).toEqual({ setpoint_c: 27 });
  });
  it("equal on and off times are refused", () => {
    expect(levelProblems("light", { ...levelFrom(), onAt: "06:00", offAt: "06:00" }).times).toBe(L.timesEqual);
  });
});

describe("measured watts", () => {
  const key = "PATCH /api/equipment/cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const M = S.measured;
  it("saves what was measured, at the level it is at when saved", async () => {
    const calls = roomApi([lamp({ level: 20, level_max: 100 })], { [key]: equipment() });
    const { user, sheet } = await open(/LED panel/);
    await user.click(within(sheet).getByRole("button", { name: M.link }));
    await user.type(within(sheet).getByLabelText(M.field), "41");
    await user.click(within(sheet).getByRole("button", { name: M.done }));
    expect(within(sheet).getByText(M.line(41, "20 %"))).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ measured_watts: 41 });
  });

  it("the line follows the level in the field", async () => {
    roomApi([lamp({ level: 20, level_max: 100, measured_watts: 41, measured_level: 20 })]);
    const { user, sheet } = await open(/LED panel/);
    const level = within(sheet).getByLabelText(L.dim, { selector: "input[type=text]" });
    await user.clear(level);
    await user.type(level, "30");
    // 41 W at 20 % is 61.5 W at 30 %.
    expect(within(sheet).getByText(M.line(41, "20 %"))).toBeInTheDocument();
    expect(within(sheet).getByText(M.preview(61.5, "30 %"))).toBeInTheDocument();
  });

  it("Measure again clears it", async () => {
    const calls = roomApi([lamp({ level: 20, level_max: 100, measured_watts: 41, measured_level: 20 })], {
      [key]: equipment(),
    });
    const { user, sheet } = await open(/LED panel/);
    expect(within(sheet).getByText(M.line(41, "20 %"))).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: M.again }));
    expect(within(sheet).queryByText(M.line(41, "20 %"))).toBeNull();
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ measured_watts: null });
  });

  it("a measure without a level says just the watts", async () => {
    roomApi([equipment({ kind: "pump", name: "Pump", measured_watts: 12 })]);
    const { sheet } = await open(/Pump/);
    expect(within(sheet).getByText(M.line(12, null))).toBeInTheDocument();
  });

  it("is hidden for gear that doesn't use power", async () => {
    roomApi([equipment({ kind: "other", name: "Timer", power: "none", watts: null, hours_per_day: null })]);
    const { sheet } = await open(/Timer/);
    expect(within(sheet).queryByRole("button", { name: M.link })).toBeNull();
  });
});
