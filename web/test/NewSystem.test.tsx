import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { NewSystem } from "../src/pages/NewSystem";
import { System } from "../src/pages/System";
import { strings } from "../src/strings";
import { AREA_ID, area } from "./fixtures";
import { mockApi, renderAt } from "./render";

const ROOM = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Grow room",
  sort: 0,
  notes: null,
  created_at: "2026-01-01T00:00:00Z",
};

async function openNewSystem() {
  mockApi({ "GET /api/locations": [ROOM], "GET /api/racks": [], "GET /api/areas": [] });
  renderAt(<NewSystem />, { path: "/systems/new", url: `/systems/new?location_id=${ROOM.id}` });
  await screen.findByRole("option", { name: ROOM.name });
}

describe("NewSystem", () => {
  it("shows fit errors before submit", async () => {
    const user = userEvent.setup();
    await openNewSystem();
    await user.selectOptions(screen.getByLabelText(strings.system.type), "dwc");
    await user.type(screen.getByLabelText(strings.system.name), "Eurobox");
    await user.selectOptions(screen.getByLabelText(strings.container.shape), "rect");
    await user.type(screen.getByLabelText(strings.container.length), "400");
    await user.type(screen.getByLabelText(strings.container.width), "300");
    await user.type(screen.getByLabelText(strings.container.height), "220");
    await user.selectOptions(screen.getByLabelText(strings.layout.type), "grid");
    const set = async (label: string, value: string) => {
      await user.clear(screen.getByLabelText(label));
      await user.type(screen.getByLabelText(label), value);
    };
    await set(strings.layout.rows, "3");
    await set(strings.layout.cols, "4");
    await set(strings.layout.pitch, "125");
    await set(strings.layout.pot, "50");
    await set(strings.layout.margin, "20");

    expect(screen.getByText("Grid is 465 × 340 mm but the container is 400 × 300 mm")).toBeVisible();
    expect(screen.getByRole("button", { name: strings.actions.save })).toBeDisabled();

    await set(strings.layout.rows, "2");
    await set(strings.layout.cols, "3");
    expect(screen.queryByText(/Grid is .* but the container is/)).not.toBeInTheDocument();
    expect(screen.getAllByTestId("site-preview")).toHaveLength(6);
    // The preview draws the spots; their internal keys stay off screen.
    expect(screen.queryByText(/R1C1/)).toBeNull();
    expect(screen.getAllByTestId("site-preview")[1]).toHaveAttribute("title", "Row 1 · spot 2");
    expect(screen.getByRole("button", { name: strings.actions.save })).toBeEnabled();
  });

  it("labels the volume by type", async () => {
    const user = userEvent.setup();
    await openNewSystem();
    await user.selectOptions(screen.getByLabelText(strings.system.type), "dwc");
    expect(screen.getByLabelText(strings.container.waterVolume)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(strings.system.type), "soil_pot");
    expect(screen.getByLabelText(strings.container.potSize)).toBeInTheDocument();
    expect(screen.queryByLabelText(strings.container.waterVolume)).not.toBeInTheDocument();
  });

  it("sends the chosen area when it creates the system", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/racks": [],
      "GET /api/areas": [area({ location_id: ROOM.id })],
      "POST /api/systems": { id: "22222222-2222-4222-8222-222222222222" },
    });
    renderAt(<NewSystem />, { path: "/systems/new", url: `/systems/new?location_id=${ROOM.id}` });
    await screen.findByRole("option", { name: ROOM.name });
    await user.selectOptions(screen.getByLabelText(strings.system.type), "soil_pot");
    await user.type(screen.getByLabelText(strings.system.name), "Pot");
    await user.selectOptions(await screen.findByLabelText(strings.areas.field), AREA_ID);
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ location_id: ROOM.id, area_id: AREA_ID });
  });

  it("offers only the v1 creatable types", async () => {
    await openNewSystem();
    const values = Array.from((screen.getByLabelText(strings.system.type) as HTMLSelectElement).options).map(
      (o) => o.value,
    );
    expect(values.sort()).toEqual(["dwc", "hydroculture", "kratky", "soil_pot", "water_culture"]);
  });
});

const SYSTEM_ID = "22222222-2222-4222-8222-222222222222";
const commissioningDwc = (rack_id: string | null) => ({
  id: SYSTEM_ID,
  location_id: ROOM.id,
  rack_id,
  type: "dwc",
  name: "Bucket",
  status: "commissioning",
  container: { shape: "round", dims_mm: { top_d: 300, bottom_d: 300, h: 360 }, volume_l: 20 },
  layout: { type: "single" },
  water_risk_override: null,
  notes: null,
  retired_at: null,
  created_at: "2026-01-01T00:00:00Z",
  water_risk: "static",
  reservoir: { id: "r1", volume_l: 20 },
  sites: [{ id: "s1", site_key: "S1", status: "active" }],
  leak_test: null,
});

describe("System", () => {
  it("asks for the battery alarm on an off-rack static system", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      [`GET /api/systems/${SYSTEM_ID}`]: commissioningDwc(null),
      [`POST /api/systems/${SYSTEM_ID}/leak-test`]: { ...commissioningDwc(null), status: "active" },
    });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYSTEM_ID}` });

    const alarm = await screen.findByLabelText(strings.leakTest.ownAlarm);
    const pass = screen.getByRole("button", { name: strings.leakTest.markPassed });
    expect(alarm).not.toBeChecked();
    expect(pass).toBeDisabled();

    await user.click(alarm);
    expect(pass).toBeEnabled();
    await user.click(pass);
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ own_alarm: true });
  });

  it("a racked system needs no battery alarm line", async () => {
    mockApi({ [`GET /api/systems/${SYSTEM_ID}`]: commissioningDwc("33333333-3333-4333-8333-333333333333") });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYSTEM_ID}` });
    expect(await screen.findByRole("button", { name: strings.leakTest.markPassed })).toBeEnabled();
    expect(screen.queryByLabelText(strings.leakTest.ownAlarm)).not.toBeInTheDocument();
  });

  it("warns about a stale leak test without blocking", async () => {
    mockApi({
      [`GET /api/systems/${SYSTEM_ID}`]: {
        ...commissioningDwc(null),
        status: "active",
        leak_test: { passed_at: "2026-01-02T00:00:00Z", note: null, stale: true },
      },
    });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYSTEM_ID}` });
    expect(await screen.findByText(strings.leakTest.staleWarning)).toBeVisible();
  });
});
