import { addDays, todayIn } from "@rhizel/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { CareTiles } from "../src/components/care/CareTiles";
import { useOffersUsage } from "../src/components/gear/UsageSection";
import { strings } from "../src/strings";
import { SYS_ID, settingsFixture, system } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

const today = new Date().toLocaleDateString("sv");
const k = (kind: string, over: object = {}) => ({
  kind,
  rule_id: `r-${kind}`,
  every_days: 3,
  learned: false,
  text: null,
  last_done: addDays(today, -1),
  due: addDays(today, 2),
  state: "soon",
  ...over,
});
const status = [
  {
    scope: { type: "system", id: SYS_ID, name: "DWC tote A" },
    kinds: [
      k("top_up", { last_done: addDays(today, -4), due: addDays(today, -1), state: "overdue" }),
      k("reading"),
      k("clean", { every_days: null, due: null, state: "none", last_done: null }),
      k("water", { every_days: 5, learned: true, last_done: today, due: addDays(today, 5), state: "ok" }),
    ],
  },
];

function setup(extra: Record<string, unknown> = {}) {
  const calls = mockApi({
    "GET /api/care/status": status,
    "GET /api/maintenance": [
      { id: "m0", kind: "top_up", time: "2026-11-01T10:00:00Z", data: { litres: 3.5 }, note: null },
    ],
    "GET /api/readings/latest": { ph: { value: 6.2, time: "2026-11-01T10:00:00Z" } },
    "POST /api/maintenance": { id: "m1", time: new Date().toISOString(), scope: { type: "system", id: SYS_ID } },
    "POST /api/readings": { entry_id: "e1", time: new Date().toISOString(), scope: { type: "system", id: SYS_ID } },
    "DELETE /api/maintenance/m1": undefined,
    ...extra,
  });
  renderAt(<CareTiles scope={{ type: "system", id: SYS_ID }} />, { path: "/", url: "/" });
  return calls;
}
const tile = (name: string) => screen.findByRole("button", { name: new RegExp(`^${name}`) });

describe("care tiles", () => {
  it("tiles show the state words and marks", async () => {
    setup();
    const top = await tile(strings.careKinds.top_up!);
    expect(top).toHaveAttribute("data-status", "due");
    expect(top).toHaveTextContent("1 d late");
    expect(await tile(strings.careKinds.reading!)).toHaveAttribute("data-status", "soon");
    expect(await tile(strings.careKinds.clean!)).toHaveTextContent(strings.care.noReminder);
    expect(await tile(strings.careKinds.water!)).toHaveTextContent(strings.care.everyLearned(5));
  });

  it("the tray check says what to do for the pot type", async () => {
    setup({
      "GET /api/care/status": [
        {
          scope: { type: "system", id: SYS_ID, name: "Basil jar", system_type: "kratky" },
          kinds: [k("check_trays")],
        },
      ],
    });
    expect(await tile("Check under the jar is dry")).toBeInTheDocument();
  });

  it("a one-tap kind saves on tap and offers Undo", async () => {
    const calls = setup();
    await userEvent.click(await tile(strings.careKinds.clean!));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({
        scope_type: "system",
        scope_id: SYS_ID,
        kind: "clean",
        at: expect.any(String),
      }),
    );
    expect(await screen.findByRole("button", { name: strings.gear.used.title })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: strings.actions.undo }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/maintenance/m1")).toBe(true),
    );
  });

  it("a top-up opens the litres sheet prefilled from the last one", async () => {
    const calls = setup();
    await userEvent.click(await tile(strings.careKinds.top_up!));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByTestId("stepper-litres-value")).toHaveTextContent("3.5"));
    await userEvent.click(within(dialog).getByRole("button", { name: strings.care.save(strings.careKinds.top_up!) }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ kind: "top_up", data: { litres: 3.5 } }),
    );
  });

  it("a sheet kind's toast has no What you used: the sheet had the section", async () => {
    setup();
    await userEvent.click(await tile(strings.careKinds.top_up!));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: strings.care.save(strings.careKinds.top_up!) }));
    expect(await screen.findByRole("button", { name: strings.actions.undo })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings.gear.used.title })).toBeNull();
  });

  it("a reading saves only the metrics that were set", async () => {
    const calls = setup();
    await userEvent.click(await tile(strings.careKinds.reading!));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByTestId("stepper-ph-value")).toHaveTextContent("6.2"));
    await userEvent.click(within(dialog).getByRole("button", { name: "EC" })); // switch EC off
    await userEvent.click(within(dialog).getByRole("button", { name: strings.care.save(strings.careKinds.reading!) }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/api/readings")?.body).toEqual({
        scope_type: "system",
        scope_id: SYS_ID,
        ph: 6.2,
        at: expect.any(String),
      }),
    );
  });

  it("double tap saves once", async () => {
    const calls = setup({ "POST /api/maintenance": () => new Promise(() => {}) });
    const clean = await tile(strings.careKinds.clean!);
    fireEvent.click(clean);
    fireEvent.click(clean);
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("a failed save keeps the values", async () => {
    setup({ "POST /api/maintenance": () => httpError(400, "Too much water", "invalid_input") });
    await userEvent.click(await tile(strings.careKinds.top_up!));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(await within(dialog).findByRole("button", { name: `More ${strings.care.litres}` }));
    await userEvent.click(within(dialog).getByRole("button", { name: strings.care.save(strings.careKinds.top_up!) }));
    expect(await within(dialog).findByText("Too much water")).toBeInTheDocument();
    expect(within(dialog).getByTestId("stepper-litres-value")).toHaveTextContent("4.0");
  });

  it("a nutrient change prefills the reservoir volume", async () => {
    mockApi({
      "GET /api/care/status": [
        { scope: { type: "system", id: SYS_ID, name: "DWC tote A" }, kinds: [k("reservoir_change")] },
      ],
      [`GET /api/systems/${SYS_ID}`]: system(),
      "GET /api/readings/latest": {},
    });
    renderAt(<CareTiles scope={{ type: "system", id: SYS_ID }} />, { path: "/", url: "/" });
    await userEvent.click(await tile(strings.careKinds.reservoir_change!));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByTestId("stepper-litres-value")).toHaveTextContent("18.0"));
  });
});

describe("today", () => {
  it("is counted in the settings timezone, the device's when it's unknown", () => {
    const now = new Date("2026-11-22T11:00:00Z");
    expect(todayIn("Pacific/Kiritimati", now)).toBe("2026-11-23");
    expect(todayIn("Etc/GMT+12", now)).toBe("2026-11-21");
    expect(todayIn("Not/AZone", now)).toBe(now.toLocaleDateString("sv"));
  });
});

describe("What you used with Supplies off", () => {
  const Probe = () => <span>{useOffersUsage()("clean") ? "offers" : "none"}</span>;
  const run = (supplies: boolean) => {
    mockApi({ "GET /api/settings": settingsFixture({ extras: { supplies } }) });
    renderAt(<Probe />, { path: "/", url: "/" });
  };
  it("offers it with Supplies on", async () => {
    run(true);
    expect(await screen.findByText("offers")).toBeInTheDocument();
  });
  it("never offers it with Supplies off", async () => {
    run(false);
    await waitFor(() => expect(screen.getByText("none")).toBeInTheDocument());
  });
});
