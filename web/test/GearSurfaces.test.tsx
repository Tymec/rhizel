import type { GearBadge } from "@rhizel/shared";
import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Batch } from "../src/pages/Batch";
import { Places } from "../src/pages/Places";
import { Plant } from "../src/pages/Plant";
import { Plants } from "../src/pages/Plants";
import { Propagation } from "../src/pages/Propagation";
import { Room } from "../src/pages/Room";
import { System } from "../src/pages/System";
import { Vessel } from "../src/pages/Vessel";
import {
  AREA_ID,
  area,
  BATCH_ID,
  batch,
  HEATED,
  plant,
  ROOM,
  SYS_ID,
  safetyFixture,
  species,
  system,
  VESSEL_ID,
  vessel,
} from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

afterEach(() => setWide(false));

const BADGE = "Heater 27 °C";
const OPENS = (words: string) => `${words}: see what affects it`;
/** The icon row, a button on the pages that have "What affects it". */
const row = (where: HTMLElement, as: "img" | "button" = "img") =>
  within(where).getByRole(as, { name: as === "button" ? OPENS(BADGE) : BADGE });
const roomApi = (extra: Record<string, unknown> = {}) =>
  mockApi({
    [`GET /api/locations/${ROOM.id}`]: ROOM,
    "GET /api/racks": [],
    "GET /api/equipment": [],
    "GET /api/areas": [],
    "GET /api/systems": [],
    "GET /api/vessels": [],
    ...extra,
  });
const openRoom = () => renderAt(<Room />, { path: "/places/:locationId", url: `/places/${ROOM.id}` });

describe("Gear icons, surface by surface", () => {
  it("the room page marks a heated vessel and not an unheated one", async () => {
    roomApi({
      "GET /api/vessels": [
        vessel({ name: "Warm tray", heated: HEATED }),
        vessel({ id: "55555555-5555-4555-8555-555555555556", name: "Jar", heated: null }),
      ],
    });
    openRoom();
    const warm = await screen.findByRole("link", { name: /Warm tray/ });
    expect(row(warm)).toBeInTheDocument();
    expect(within(screen.getByRole("link", { name: /Jar/ })).queryByRole("img", { name: /Heater/ })).toBeNull();
  });

  it("a vessel with a whole-room heater only shows no badge", async () => {
    roomApi({ "GET /api/vessels": [vessel({ heated: null })], "GET /api/systems": [system({ heated: null })] });
    openRoom();
    await screen.findByRole("link", { name: /Cube tray/ });
    expect(screen.queryByRole("img", { name: /Heater/ })).toBeNull();
  });

  it("the area groups mark heated systems and vessels", async () => {
    roomApi({
      "GET /api/areas": [area()],
      "GET /api/systems": [system({ area_id: AREA_ID, area_name: "Grow shelf", heated: HEATED })],
      "GET /api/vessels": [vessel({ heated: HEATED })],
    });
    openRoom();
    const shelf = await screen.findByRole("region", { name: "Grow shelf" });
    expect(row(within(shelf).getByRole("link", { name: /DWC tote A/ }))).toBeInTheDocument();
    const none = screen.getByRole("region", { name: /Not in an area|^$/ });
    expect(row(within(none).getByRole("link", { name: /Cube tray/ }))).toBeInTheDocument();
  });

  it("the places list marks a heated system and vessel", async () => {
    mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/systems": [system({ heated: HEATED })],
      "GET /api/vessels": [vessel({ heated: HEATED })],
      "GET /api/plants": [],
      "GET /api/species": species,
      "GET /api/products": [],
    });
    renderAt(<Places />, { path: "/places", url: "/places" });
    const sys = await screen.findByRole("link", { name: /DWC tote A/ });
    expect(row(sys)).toBeInTheDocument();
    expect(row(screen.getByRole("link", { name: /Cube tray/ }))).toBeInTheDocument();
  });

  it("Propagate's vessel panel shows the gear icons", async () => {
    mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/areas": [],
      "GET /api/vessels": [vessel({ heated: HEATED })],
      "GET /api/seed-batches": [batch()],
      "GET /api/plants": [],
      "GET /api/species": species,
    });
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    const panel = await screen.findByRole("region", { name: "Cube tray" });
    expect(row(panel)).toBeInTheDocument();
  });

  it("the system page shows the gear icons in its header", async () => {
    mockApi({
      [`GET /api/systems/${SYS_ID}`]: system({ heated: HEATED }),
      [`GET /api/locations/${ROOM.id}`]: ROOM,
      "GET /api/species": species,
      "GET /api/areas": [],
      "GET /api/affects": [],
      "GET /api/plants": [],
    });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });
    const title = await screen.findByRole("heading", { level: 1, name: "DWC tote A" });
    const head = title.closest("header") as HTMLElement;
    expect(row(head, "button")).toBeInTheDocument();
    // Under the subtitle on its own line, so a long title never loses room to it.
    expect(row(head, "button").closest(".page-head-badges")).not.toBeNull();
    expect(title.contains(row(head, "button"))).toBe(false);
  });

  it("the vessel page shows the gear icons", async () => {
    mockApi({
      [`GET /api/vessels/${VESSEL_ID}`]: vessel({ heated: HEATED }),
      "GET /api/seed-batches": [batch()],
      "GET /api/plants": [],
      "GET /api/species": species,
      "GET /api/locations": [ROOM],
      "GET /api/areas": [],
      "GET /api/affects": [],
    });
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    const title = await screen.findByRole("heading", { level: 1, name: "Cube tray" });
    expect(row(title.closest("header") as HTMLElement, "button")).toBeInTheDocument();
  });

  it("the batch page shows its tray's gear icons", async () => {
    mockApi({
      [`GET /api/seed-batches/${BATCH_ID}`]: batch({ heated: HEATED }),
      [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
      "GET /api/species": species,
      "GET /api/settings": { timezone: "UTC" },
      "GET /api/photos": [],
    });
    renderAt(<Batch />, { path: "/batches/:id", url: `/batches/${BATCH_ID}` });
    expect(await screen.findByRole("img", { name: BADGE })).toBeInTheDocument();
  });

  const gear = (over: Partial<GearBadge> = {}): GearBadge => ({
    equipment_id: HEATED.equipment_id,
    kind: "heater",
    name: "Heat mat",
    whole_room: false,
    off: false,
    setpoint_c: 27,
    ...over,
  });
  const roomLight = gear({
    equipment_id: "99999999-9999-4999-8999-999999999999",
    kind: "light",
    name: "Ceiling",
    whole_room: true,
    setpoint_c: null,
  });
  const plantsApi = (plants: unknown[]) =>
    mockApi({
      "GET /api/species": species,
      "GET /api/locations": [ROOM],
      "GET /api/systems": [system()],
      "GET /api/vessels": [vessel()],
      "GET /api/plants": plants,
      "GET /api/safety": safetyFixture(),
      "GET /api/alerts": [],
    });

  it("cards leave out whole-room equipment", async () => {
    roomApi({ "GET /api/vessels": [vessel({ gear: [roomLight, gear()] })] });
    openRoom();
    expect(row(await screen.findByRole("link", { name: /Cube tray/ }))).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /ight/ })).toBeNull();
  });

  it("the Plants list shows icons on a plant alone in its pot, without the room's", async () => {
    const p = plant({ gear: [roomLight, gear()] });
    plantsApi([p]);
    renderAt(<Plants />, { path: "/plants", url: "/plants" });
    expect(row(await screen.findByRole("link", { name: new RegExp(p.name) }))).toBeInTheDocument();
  });

  it("plants sharing a system show no icons in the Plants list", async () => {
    const a = plant({ name: "First", gear: [gear()] });
    const b = plant({ id: "55555555-5555-4555-8555-555555555557", name: "Second", gear: [gear()] });
    plantsApi([a, b]);
    renderAt(<Plants />, { path: "/plants", url: "/plants" });
    await screen.findByRole("link", { name: /Second/ });
    expect(screen.queryByRole("img", { name: /Heater/ })).toBeNull();
  });

  it("the plant page shows everything reaching the plant, whole-room equipment included", async () => {
    const p = plant({ gear: [roomLight, gear()] });
    mockApi({
      [`GET /api/plants/${p.id}`]: p,
      "GET /api/species": species,
      [`GET /api/species/${p.species.id}`]: species[0],
      [`GET /api/systems/${SYS_ID}`]: system(),
      "GET /api/systems": [system()],
      "GET /api/locations": [ROOM],
      "GET /api/areas": [],
      "GET /api/affects": [],
      "GET /api/vessels": [vessel()],
      "GET /api/plants": [p],
      [`GET /api/plants/${p.id}/timeline`]: [],
      [`GET /api/plants/${p.id}/harvests`]: { harvests: [], stats: {} },
      [`GET /api/plants/${p.id}/health-issues`]: [],
    });
    renderAt(<Plant />, { path: "/plants/:id", url: `/plants/${p.id}` });
    await screen.findByRole("heading", { level: 1, name: p.name });
    expect((await screen.findAllByRole("button", { name: OPENS("Light, heater 27 °C") })).length).toBeGreaterThan(0);
  });
});
