import type { CareStatus } from "@rhizel/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { careSub } from "../src/components/care/careWords";
import { LidMap } from "../src/components/LidMap";
import { AddPlant } from "../src/pages/AddPlant";
import { Plant } from "../src/pages/Plant";
import { Plants } from "../src/pages/Plants";
import { Today } from "../src/pages/Today";
import { strings } from "../src/strings";
import { plant, ROOM, SYS_ID, species, system, vessel } from "./fixtures";
import { mockApi, renderAt } from "./render";

// Settling in, resting, display plants and lineage (care modifiers design).

const harvests = {
  harvests: [],
  stats: {
    harvests: 0,
    total_count: 0,
    total_weight_g: 0,
    best_g: null,
    worst_g: null,
    average_g: null,
    per_week: [],
    biggest_fruit_g: null,
    smallest_fruit_g: null,
    average_fruit_g: null,
  },
};
const settling = {
  started_at: "2026-11-18T10:00:00.000Z",
  ends_at: "2026-12-23T10:00:00.000Z",
  day: 7,
  days: 35,
  reason: "repot",
};

function api(p: ReturnType<typeof plant>, extra: Record<string, unknown> = {}) {
  return mockApi({
    [`GET /api/plants/${p.id}`]: p,
    "GET /api/species": species,
    [`GET /api/species/${p.species.id}`]: species[0],
    [`GET /api/systems/${SYS_ID}`]: system(),
    "GET /api/systems": [system()],
    "GET /api/locations": [ROOM],
    "GET /api/vessels": [vessel()],
    "GET /api/plants": [p],
    [`GET /api/plants/${p.id}/timeline`]: [],
    [`GET /api/plants/${p.id}/harvests`]: harvests,
    [`GET /api/plants/${p.id}/health-issues`]: [],
    "GET /api/care/status": [],
    "GET /api/care/summary": {},
    "GET /api/settings": { timezone: "UTC" },
    ...extra,
  });
}
const openPlant = (id: string) => renderAt(<Plant />, { path: "/plants/:id", url: `/plants/${id}` });

describe("plant page", () => {
  it("shows the settling pill; its sheet adds 7 days", async () => {
    const p = plant({ recovery: settling, modifiers: ["settling"], last_repot: "2026-11-18T10:00:00.000Z" });
    const calls = api(p, { [`POST /api/plants/${p.id}/recovery`]: p });
    openPlant(p.id);
    await userEvent.click(await screen.findByRole("button", { name: "Settling in · day 7/35" }));
    expect(screen.queryByText(/Repotted/)).not.toBeInTheDocument();
    expect(await screen.findByText("Day 7 of 35")).toBeInTheDocument();
    expect(screen.getByText(/Fertilize reminders resume on 23 Dec/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: strings.settling.extend }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ action: "extend", days: 7 }));
  });

  it("shows where a division came from, and Resting", async () => {
    const p = plant({
      modifiers: ["resting"],
      parent: {
        id: "44444444-4444-4444-8444-444444444444",
        name: "Parent A",
        status: "divided",
        acquired_at: "2026-11-17",
        ended_at: "2026-11-18T10:00:00.000Z",
      },
    });
    api(p);
    openPlant(p.id);
    const link = await screen.findByRole("link", { name: /From Parent A · bought 17 Nov, divided 18 Nov/ });
    expect(link).toHaveAttribute("href", "/plants/44444444-4444-4444-8444-444444444444");
    expect(screen.getByText(strings.settling.resting)).toBeInTheDocument();
  });

  it("a display plant has no stage or harvest actions and can switch to growth tracking", async () => {
    const p = plant({ tracking: "display", modifiers: ["display"] });
    const calls = api(p, { [`PATCH /api/plants/${p.id}`]: { ...p, tracking: "full" } });
    openPlant(p.id);
    expect(await screen.findByText(strings.settling.display)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: new RegExp(strings.plant.tiles.stage) })).toBeNull();
    expect(screen.queryByRole("button", { name: new RegExp(strings.plant.tiles.harvest) })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: new RegExp(strings.plant.tiles.more) }));
    await userEvent.click(await screen.findByRole("switch", { name: new RegExp(strings.settling.trackGrowth) }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ tracking: "full" }));
  });
});

describe("plant rows", () => {
  it("carry the settling and display badges", async () => {
    mockApi({
      "GET /api/plants": [
        plant({ recovery: settling, modifiers: ["settling"] }),
        plant({
          id: "55555555-5555-4555-8555-555555555555",
          name: "Leaf",
          tracking: "display",
          modifiers: ["display"],
        }),
      ],
      "GET /api/systems": [system()],
      "GET /api/locations": [ROOM],
      "GET /api/vessels": [vessel()],
      "GET /api/species": species,
      "GET /api/care/summary": {},
      "GET /api/settings": { timezone: "UTC" },
    });
    renderAt(<Plants />, { path: "/plants", url: "/plants" });
    expect(await screen.findByText("Settling in · 7/35")).toBeInTheDocument();
    expect(screen.getByText(strings.settling.display)).toBeInTheDocument();
  });
});

describe("add plant", () => {
  it("a division asks where it came from and settles in by default", async () => {
    const parent = plant({ id: "66666666-6666-4666-8666-666666666666", name: "Parent B", status: "divided" });
    const calls = mockApi({
      "GET /api/species": species,
      "GET /api/plants": [parent],
      "GET /api/systems": [system()],
      "GET /api/locations": [ROOM],
      "GET /api/vessels": [vessel()],
      "GET /api/settings": { timezone: "UTC" },
      "POST /api/plants": plant(),
    });
    renderAt(<AddPlant />, { path: "/plants/new", url: "/plants/new" });
    await userEvent.type(await screen.findByRole("textbox", { name: /What is it/ }), "mon");
    await userEvent.click(screen.getByRole("radio", { name: "Monstera" }));
    await userEvent.click(screen.getByRole("button", { name: strings.plants.origins.division }));
    expect(screen.getByRole("switch", { name: strings.lineage.settleSplit })).toHaveAttribute("aria-checked", "true");
    await userEvent.selectOptions(await screen.findByLabelText(/From plant/), parent.id);
    await userEvent.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    await waitFor(() => {
      const body = calls.find((c) => c.method === "POST")?.body as Record<string, unknown>;
      expect(body).toMatchObject({ origin: "division", parent_plant_id: parent.id, settling_in: true });
    });
  });
});

describe("care tile words", () => {
  const k = (over: Partial<CareStatus>): CareStatus => ({
    kind: "fertilize",
    rule_id: "r",
    every_days: 28,
    learned: false,
    text: null,
    last_done: null,
    due: "2026-12-01",
    state: "ok",
    paused: null,
    hint: null,
    ...over,
  });
  it("say why feeding is paused and add the watering hint", () => {
    expect(careSub(k({ paused: { reason: "settling", until: "2026-12-23" }, due: null }), "2026-11-24")).toBe(
      "Paused while it settles in · resumes 23 Dec",
    );
    expect(careSub(k({ paused: { reason: "resting", until: null } }), "2026-11-24")).toBe("Paused while it rests");
    expect(careSub(k({ paused: { reason: "empty", until: null } }), "2026-11-24")).toBe(
      "Paused while nothing grows here",
    );
    expect(
      careSub(
        k({ kind: "water", hint: "Only when the top few cm are dry", state: "soon", due: "2026-11-25" }),
        "2026-11-24",
      ),
    ).toMatch(/^Only when the top few cm are dry · /);
  });
});

describe("follow-ups", () => {
  it("Today shows who is settling in on the pot's water task", async () => {
    const today = new Date().toLocaleDateString("sv");
    mockApi({
      "GET /api/tasks": [
        {
          id: "rule:w",
          kind: "water",
          text: null,
          scope: { type: "system", id: SYS_ID, name: "Big pot", room: "Living room" },
          due: today,
          state: "soon",
          late_days: 0,
          hint: "Only when the top few cm are dry",
          litres: null,
          source: "rule",
          settling: { plant: "Monstera 1", day: 7, days: 35 },
        },
      ],
      "GET /api/settings": { timezone: "UTC" },
      "GET /api/care/status": [],
      "GET /api/maintenance": [],
      "GET /api/readings/latest": {},
      "GET /api/locations": [ROOM],
      "GET /api/systems": [system()],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/care/summary": {},
      "GET /api/activity": { entries: [], next: null },
    });
    renderAt(<Today />, { path: "/", url: "/" });
    expect(await screen.findByText("Monstera 1 settling in · 7/35")).toBeInTheDocument();
    expect(screen.getByText(/Only when the top few cm are dry/)).toBeInTheDocument();
  });

  it("a settling plant's spot is ringed and says so", () => {
    renderAt(
      <LidMap
        layout={{ type: "single" }}
        occupants={{ S1: [{ id: "p1", name: "Monstera 1", icon: "foliage", settling: true }] }}
        size="full"
      />,
      { path: "/", url: "/" },
    );
    const spot = screen.getByRole("link", { name: "Monstera 1 · settling in" });
    expect(spot).toHaveClass("hole-settling");
  });

  it("counts keep display plants apart", () => {
    expect(strings.places.plantCount(2, 1)).toBe("2 plants · 1 display");
    expect(strings.places.plantCount(0, 1)).toBe("1 display");
    expect(strings.places.plantCount(1)).toBe("1 plant");
    expect(strings.places.vesselCount(1, 0, 1)).toBe("1 plant · 1 display");
  });
});
