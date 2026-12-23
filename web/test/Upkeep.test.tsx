import { addDays, todayIn } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Equipment } from "../src/pages/Equipment";
import { strings } from "../src/strings";
import { EQUIPMENT_ID, equipment, product, ROOM, rule, settingsFixture, tool } from "./fixtures";
import { mockApi, renderAt } from "./render";

const U = strings.gear.upkeep;
const P = strings.gear.page;
const today = todayIn(settingsFixture().timezone);

const detail = (e: Record<string, unknown>) => ({
  ...e,
  month_cost_minor: null,
  month_kwh: null,
  readings: [],
  recent_log: [],
  photos: [],
  delete_counts: { rules: 0, open_tasks: 0, logs: 0, readings: 0, photos: 0, stills: 0 },
});
const status = (kinds: Record<string, unknown>[]) => [
  { scope: { type: "equipment", id: EQUIPMENT_ID, name: "pH pen" }, kinds },
];
const kind = (over: Record<string, unknown> = {}) => ({
  kind: "calibrate",
  rule_id: rule().id,
  every_days: 14,
  learned: false,
  text: null,
  last_done: addDays(today, -11),
  due: addDays(today, 3),
  state: "ok",
  paused: null,
  hint: null,
  ...over,
});

function page(e: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const calls = mockApi({
    [`GET /api/equipment/${EQUIPMENT_ID}`]: detail(e),
    "GET /api/locations": [ROOM],
    "GET /api/settings": settingsFixture(),
    "GET /api/care/rules": [],
    "GET /api/care/status": [],
    ...extra,
  });
  renderAt(<Equipment />, { path: "/equipment/:id", url: `/equipment/${EQUIPMENT_ID}` });
  return calls;
}
const withRule = (over: Record<string, unknown> = {}, k: Record<string, unknown> = {}) => ({
  "GET /api/care/rules": [rule(over)],
  "GET /api/care/status": status([kind(k)]),
});

describe("Upkeep on equipment", () => {
  it("a tool's page shows Upkeep first with three chips when it has no reminders", async () => {
    page(tool());
    const card = await screen.findByRole("region", { name: P.upkeep });
    expect(within(card).getByText(P.upkeepEmptyTitle)).toBeInTheDocument();
    for (const c of [U.calibrateChip, U.cleanChip, U.otherChip])
      expect(within(card).getByRole("button", { name: c })).toBeInTheDocument();
  });

  it("Calibrate every 14 days creates the rule at once", async () => {
    const calls = page(tool(), { "POST /api/care/rules": () => rule() });
    await userEvent.click(await screen.findByRole("button", { name: U.calibrateChip }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/care/rules")).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.path === "/api/care/rules")?.body).toEqual({
      scope_type: "equipment",
      scope_id: EQUIPMENT_ID,
      kind: "calibrate",
      every_days: 14,
    });
  });

  it("Clean every 30 days creates the rule at once", async () => {
    const calls = page(tool(), { "POST /api/care/rules": () => rule({ kind: "clean", every_days: 30 }) });
    await userEvent.click(await screen.findByRole("button", { name: U.cleanChip }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/care/rules")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ kind: "clean", every_days: 30 });
  });

  it("Other opens the reminder sheet with Custom chosen and asks for the text", async () => {
    page(tool());
    await userEvent.click(await screen.findByRole("button", { name: U.otherChip }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByLabelText(strings.reminders.kind)).toHaveValue("custom");
    expect(within(sheet).getByLabelText(strings.reminders.text)).toBeInTheDocument();
  });

  it("a light shows no Upkeep until a reminder exists, then shows it after Now", async () => {
    page(equipment());
    await screen.findByRole("heading", { name: "LED panel" });
    expect(screen.queryByRole("region", { name: P.upkeep })).toBeNull();
  });

  it("a light with a reminder shows Upkeep after Now", async () => {
    page(equipment(), withRule());
    const card = await screen.findByRole("region", { name: P.upkeep });
    const now = screen.getByRole("region", { name: P.now });
    expect(now.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("Add reminder in the page menu opens the sheet and the new rule appears as a row", async () => {
    let made = false;
    page(equipment(), {
      "GET /api/care/rules": () => (made ? [rule()] : []),
      "GET /api/care/status": () => (made ? status([kind()]) : []),
      "POST /api/care/rules": () => {
        made = true;
        return rule();
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: P.menu }));
    await userEvent.click(await screen.findByRole("button", { name: new RegExp(U.addReminder) }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByLabelText(strings.reminders.kind)).toHaveValue("calibrate");
    await userEvent.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    const card = await screen.findByRole("region", { name: P.upkeep });
    expect(await within(card).findByText(strings.careKinds.calibrate!)).toBeInTheDocument();
  });

  it("rows read Every 14 days, due, Last done and Never done", async () => {
    const other = rule({ id: "rrrrrrrr-rrrr-4rrr-8rrr-rrrrrrrrrrr2", kind: "clean", every_days: 30 });
    page(tool(), {
      "GET /api/care/rules": [rule(), other],
      "GET /api/care/status": status([
        kind(),
        kind({ kind: "clean", rule_id: other.id, every_days: 30, last_done: null, due: addDays(today, 20) }),
      ]),
    });
    const card = await screen.findByRole("region", { name: P.upkeep });
    expect(await within(card).findByText(new RegExp(`^${U.every(14)} · due `))).toBeInTheDocument();
    expect(within(card).getByText(/^Last done /)).toBeInTheDocument();
    expect(within(card).getByText(U.neverDone)).toBeInTheDocument();
  });

  it("Log opens the sheet with the rule's kind chosen and saves a maintenance entry for the equipment", async () => {
    const calls = page(tool(), {
      ...withRule(),
      "POST /api/maintenance": () => ({
        id: "m1",
        time: "2026-12-17T10:00:00Z",
        scope: { type: "equipment", id: EQUIPMENT_ID },
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: U.log }));
    const sheet = await screen.findByRole("dialog", { name: U.logTitle });
    expect(within(sheet).getByRole("button", { name: "Calibrate", pressed: true })).toBeInTheDocument();
    // The chooser reads as the spec names it (§6.2.1a), short enough to stay on one line on a phone.
    for (const k of ["Clean", "Check", "Other"])
      expect(within(sheet).getByRole("button", { name: k, pressed: false })).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/maintenance" && c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.path === "/api/maintenance" && c.method === "POST")?.body).toMatchObject({
      scope_type: "equipment",
      scope_id: EQUIPMENT_ID,
      kind: "calibrate",
    });
  });

  it("calibrate takes an optional slope between 0 and 150", async () => {
    const calls = page(tool(), {
      ...withRule(),
      "POST /api/maintenance": () => ({
        id: "m1",
        time: "2026-12-17T10:00:00Z",
        scope: { type: "equipment", id: EQUIPMENT_ID },
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: U.log }));
    const sheet = await screen.findByRole("dialog", { name: U.logTitle });
    await userEvent.type(within(sheet).getByLabelText(U.slopePct), "96");
    await userEvent.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/maintenance" && c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.path === "/api/maintenance" && c.method === "POST")?.body).toMatchObject({
      data: { slope_pct: 96 },
    });
  });

  it("a slope above 150 is refused with the plain message", async () => {
    const calls = page(tool(), withRule());
    await userEvent.click(await screen.findByRole("button", { name: U.log }));
    const sheet = await screen.findByRole("dialog", { name: U.logTitle });
    await userEvent.type(within(sheet).getByLabelText(U.slopePct), "151");
    expect(within(sheet).getByText(U.slopeBad)).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: strings.actions.save })).toBeDisabled();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("Log upkeep with a product use sends the use with the log", async () => {
    const calls = page(tool(), {
      ...withRule({ kind: "clean" }, { kind: "clean" }),
      "GET /api/products": [product({ product_role: "sanitiser", unit: "ml" })],
      "POST /api/maintenance": () => ({
        id: "m1",
        time: "2026-12-17T10:00:00Z",
        scope: { type: "equipment", id: EQUIPMENT_ID },
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: U.log }));
    const sheet = await screen.findByRole("dialog", { name: U.logTitle });
    await userEvent.click(await within(sheet).findByRole("button", { name: strings.gear.used.addLine }));
    await userEvent.click(await within(sheet).findByText("Part A"));
    await userEvent.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/maintenance" && c.method === "POST")).toBe(true));
    const body = calls.find((c) => c.path === "/api/maintenance" && c.method === "POST")?.body as { uses?: unknown[] };
    expect(body.uses).toHaveLength(1);
  });

  it("a retired tool shows its reminders dim without Log", async () => {
    page(tool({ status: "retired", retired_at: "2026-12-01" }), withRule());
    const card = await screen.findByRole("region", { name: P.upkeep });
    expect(await within(card).findByText(strings.careKinds.calibrate!)).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: U.log })).toBeNull();
  });

  it("choosing Clean on equipment defaults to every 30 days, and other kinds stay at 7", async () => {
    page(tool());
    await userEvent.click(await screen.findByRole("button", { name: U.otherChip }));
    const sheet = await screen.findByRole("dialog");
    const kindSelect = within(sheet).getByLabelText(strings.reminders.kind);
    const days = () =>
      within(within(sheet).getByRole("group", { name: strings.reminders.days })).getByRole("spinbutton");
    await userEvent.selectOptions(kindSelect, "clean");
    expect(days()).toHaveValue(30);
    await userEvent.selectOptions(kindSelect, "check");
    expect(days()).toHaveValue(7);
  });

  it("equipment reminder kinds exclude water and reading", async () => {
    page(tool());
    await userEvent.click(await screen.findByRole("button", { name: U.otherChip }));
    const sheet = await screen.findByRole("dialog");
    const options = within(sheet).getByLabelText(strings.reminders.kind).querySelectorAll("option");
    const values = [...options].map((o) => (o as HTMLOptionElement).value);
    expect(values.sort()).toEqual(["calibrate", "check", "clean", "custom"]);
  });
});
