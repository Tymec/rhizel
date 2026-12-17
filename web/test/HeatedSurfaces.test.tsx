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

const BADGE = "Heated · 27 °C";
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

describe("Heated badge, surface by surface", () => {
  it("the room page marks a heated vessel and not an unheated one", async () => {
    roomApi({
      "GET /api/vessels": [
        vessel({ name: "Warm tray", heated: HEATED }),
        vessel({ id: "55555555-5555-4555-8555-555555555556", name: "Jar", heated: null }),
      ],
    });
    openRoom();
    const warm = await screen.findByRole("link", { name: /Warm tray/ });
    expect(within(warm).getByText(BADGE)).toBeInTheDocument();
    expect(within(screen.getByRole("link", { name: /Jar/ })).queryByText(/Heated/)).toBeNull();
  });

  it("a vessel with a whole-room heater only shows no badge", async () => {
    roomApi({ "GET /api/vessels": [vessel({ heated: null })], "GET /api/systems": [system({ heated: null })] });
    openRoom();
    await screen.findByRole("link", { name: /Cube tray/ });
    expect(screen.queryByText(/Heated/)).toBeNull();
  });

  it("the area groups mark heated systems and vessels", async () => {
    roomApi({
      "GET /api/areas": [area()],
      "GET /api/systems": [system({ area_id: AREA_ID, area_name: "Grow shelf", heated: HEATED })],
      "GET /api/vessels": [vessel({ heated: HEATED })],
    });
    openRoom();
    const shelf = await screen.findByRole("region", { name: "Grow shelf" });
    expect(within(within(shelf).getByRole("link", { name: /DWC tote A/ })).getByText(BADGE)).toBeInTheDocument();
    const none = screen.getByRole("region", { name: /Not in an area|^$/ });
    expect(within(within(none).getByRole("link", { name: /Cube tray/ })).getByText(BADGE)).toBeInTheDocument();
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
    expect(within(sys).getByText(BADGE)).toBeInTheDocument();
    expect(within(screen.getByRole("link", { name: /Cube tray/ })).getByText(BADGE)).toBeInTheDocument();
  });

  it("Propagate's vessel panel shows Heated · 27 °C", async () => {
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
    expect(within(panel).getByText(BADGE)).toBeInTheDocument();
  });

  it("the system page shows Heated in its header", async () => {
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
    expect(within(head).getByText(BADGE)).toBeInTheDocument();
    // Under the subtitle on its own line, so a long title never loses room to it.
    expect(within(head).getByText(BADGE).closest(".page-head-badges")).not.toBeNull();
    expect(title.contains(within(head).getByText(BADGE))).toBe(false);
  });

  it("the vessel page shows Heated · 27 °C", async () => {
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
    expect(within(title.closest("header") as HTMLElement).getByText(BADGE)).toBeInTheDocument();
  });

  it("the batch page shows its tray's Heated badge", async () => {
    mockApi({
      [`GET /api/seed-batches/${BATCH_ID}`]: batch({ heated: HEATED }),
      [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
      "GET /api/species": species,
      "GET /api/settings": { timezone: "UTC" },
      "GET /api/photos": [],
    });
    renderAt(<Batch />, { path: "/batches/:id", url: `/batches/${BATCH_ID}` });
    expect(await screen.findByText(BADGE)).toBeInTheDocument();
  });

  it("a plant row and the plant page show no Heated badge", async () => {
    const p = plant({ heated: HEATED });
    mockApi({
      "GET /api/species": species,
      "GET /api/locations": [ROOM],
      "GET /api/systems": [system()],
      "GET /api/vessels": [vessel()],
      "GET /api/plants": [p],
      "GET /api/safety": safetyFixture(),
      "GET /api/alerts": [],
    });
    renderAt(<Plants />, { path: "/plants", url: "/plants" });
    await screen.findByRole("link", { name: new RegExp(p.name) });
    expect(screen.queryByText(/Heated/)).toBeNull();
  });

  it("the plant page shows no Heated badge either", async () => {
    const p = plant({ heated: HEATED });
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
    expect(screen.queryByText(/Heated/)).toBeNull();
  });
});
