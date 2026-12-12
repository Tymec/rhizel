import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Plant } from "../src/pages/Plant";
import { Room } from "../src/pages/Room";
import { System } from "../src/pages/System";
import { Vessel } from "../src/pages/Vessel";
import { strings } from "../src/strings";
import {
  AREA_ID,
  area,
  envReading,
  lightView,
  plant,
  ROOM,
  SYS_ID,
  settingsFixture,
  species,
  system,
  VESSEL_ID,
  vessel,
} from "./fixtures";
import { mockApi, renderAt } from "./render";

const T = strings.light;
const P = plant();
const pid = P.id;

function api(extra: Record<string, unknown> = {}) {
  return mockApi({
    [`GET /api/plants/${pid}`]: P,
    "GET /api/species": species,
    [`GET /api/species/${P.species.id}`]: species[0],
    [`GET /api/systems/${SYS_ID}`]: system(),
    "GET /api/systems": [system()],
    "GET /api/locations": [ROOM],
    "GET /api/areas": [],
    "GET /api/affects": [],
    "GET /api/vessels": [vessel()],
    "GET /api/plants": [P],
    [`GET /api/plants/${pid}/timeline`]: [],
    [`GET /api/plants/${pid}/harvests`]: { harvests: [], stats: {} },
    [`GET /api/plants/${pid}/health-issues`]: [],
    "GET /api/settings": settingsFixture(),
    ...extra,
  });
}
const open = () => renderAt(<Plant />, { path: "/plants/:id", url: `/plants/${pid}` });
const inRange = lightView({
  verdict: "in_range",
  range: [10000, 30000],
  dli: 26,
  dli_verdict: "in_range",
  dli_range: [12, 30],
});
const line = async () => (await screen.findByRole("button", { name: new RegExp(`^${T.title}`) })).textContent ?? "";

describe("the light line on a plant", () => {
  it.each([
    ["lux", "23k lx · in range"],
    ["dli", "≈ 26 mol/day · in range"],
    ["both", "23k lx · in range · ≈ 26 mol/day · in range"],
  ] as const)("%s setting", async (display, text) => {
    api({
      "GET /api/settings": settingsFixture({ light_display: display }),
      "GET /api/light": { light: inRange },
    });
    open();
    expect(await line()).toContain(text);
  });

  it("DLI falls back to lux when no DLI can be worked out", async () => {
    api({
      "GET /api/settings": settingsFixture({ light_display: "dli" }),
      "GET /api/light": { light: { ...inRange, dli: null, dli_verdict: null } },
    });
    open();
    expect(await line()).toContain("23k lx · in range");
  });

  it("a stale reading shows its date and no verdict", async () => {
    api({
      "GET /api/light": { light: lightView({ stale: true, time: "2026-11-03T12:00:00Z", verdict: "low" }) },
    });
    open();
    const text = await line();
    expect(text).toContain("23k lx · 3 Nov");
    expect(text).not.toContain("low");
  });

  it("shows the stage's range under the card", async () => {
    api({ "GET /api/light": { light: inRange } });
    open();
    expect(await screen.findByText(T.rangeLine("10k–30k lx", "12–30 mol/day"))).toBeInTheDocument();
  });

  it("is hidden without a reading", async () => {
    api({ "GET /api/light": { light: null } });
    open();
    await screen.findByRole("heading", { name: P.name });
    await waitFor(() => expect(screen.queryByRole("button", { name: new RegExp(`^${T.title}`) })).toBeNull());
  });

  it("tapping it opens the readings, which can log another", async () => {
    const user = userEvent.setup();
    api({
      "GET /api/light": { light: inRange },
      "GET /api/env-readings": [envReading()],
      "GET /api/equipment": [],
    });
    open();
    await user.click(await screen.findByRole("button", { name: new RegExp(`^${T.title}`) }));
    const sheet = await screen.findByRole("dialog", { name: T.readingsTitle });
    await user.click(within(sheet).getByRole("button", { name: T.log }));
    expect(await screen.findByRole("dialog", { name: T.logTitle })).toBeInTheDocument();
  });

  it("the More care sheet has a Log light row that opens the sheet on the plant", async () => {
    const user = userEvent.setup();
    api({ "GET /api/light": { light: null }, "GET /api/care/status": [] });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.moreCare }));
    await user.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: T.log }));
    const sheet = await screen.findByRole("dialog", { name: T.logTitle });
    expect(within(sheet).getByText(P.name)).toBeInTheDocument();
  });
});

describe("light on a system", () => {
  it("shows its own latest lux, muted and without a verdict, only when there is one", async () => {
    mockApi({
      [`GET /api/systems/${SYS_ID}`]: system(),
      [`GET /api/locations/${ROOM.id}`]: ROOM,
      "GET /api/locations": [ROOM],
      "GET /api/species": species,
      "GET /api/plants": [],
      "GET /api/areas": [],
      "GET /api/affects": [],
      "GET /api/settings": settingsFixture(),
      "GET /api/light": { lux: { value: 9000, time: new Date().toISOString() } },
    });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });
    const row = await screen.findByRole("button", { name: new RegExp(`^${T.title}`) });
    expect(row).toHaveTextContent("9k lx");
    expect(row).not.toHaveTextContent(T.verdicts.in_range);
  });

  it("the menu's Log light opens the sheet on the system", async () => {
    const user = userEvent.setup();
    mockApi({
      [`GET /api/systems/${SYS_ID}`]: system(),
      [`GET /api/locations/${ROOM.id}`]: ROOM,
      "GET /api/locations": [ROOM],
      "GET /api/species": species,
      "GET /api/plants": [],
      "GET /api/areas": [],
      "GET /api/affects": [],
      "GET /api/light": { lux: null },
    });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });
    await user.click(await screen.findByRole("button", { name: strings.system.menu }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: T.log }));
    const sheet = await screen.findByRole("dialog", { name: T.logTitle });
    expect(within(sheet).getByText(system().name)).toBeInTheDocument();
  });
});

describe("Log light on a vessel and an area", () => {
  it("a vessel's menu opens the sheet on the vessel", async () => {
    const user = userEvent.setup();
    mockApi({
      [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
      "GET /api/batches": [],
      "GET /api/plants": [],
      "GET /api/species": [],
      "GET /api/locations": [ROOM],
      "GET /api/systems": [],
      "GET /api/vessels": [vessel()],
      "GET /api/racks": [],
      "GET /api/areas": [],
      "GET /api/equipment": [],
      "GET /api/affects": [],
      "GET /api/light": { lux: null },
    });
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    await user.click(await screen.findByRole("button", { name: strings.propagation.actions }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: T.log }));
    const sheet = await screen.findByRole("dialog", { name: T.logTitle });
    expect(within(sheet).getByText(vessel().name)).toBeInTheDocument();
  });

  it("an area's header has Log light, preset on the area", async () => {
    const user = userEvent.setup();
    mockApi({
      [`GET /api/locations/${ROOM.id}`]: ROOM,
      "GET /api/locations": [ROOM],
      "GET /api/racks": [],
      "GET /api/systems": [system({ area_id: AREA_ID, area_name: "Grow shelf" })],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/areas": [area()],
      "GET /api/equipment": [],
      "GET /api/settings": settingsFixture(),
    });
    renderAt(<Room />, { path: "/places/:locationId", url: `/places/${ROOM.id}` });
    const group = await screen.findByRole("region", { name: "Grow shelf" });
    await user.click(within(group).getByRole("button", { name: T.log }));
    const sheet = await screen.findByRole("dialog", { name: T.logTitle });
    expect(within(sheet).getByText("Grow shelf")).toBeInTheDocument();
  });
});
