import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Propagation } from "../src/pages/Propagation";
import { strings } from "../src/strings";
import { batch, PACKET_ID, packet, plant, ROOM, species, VESSEL_ID, vessel } from "./fixtures";
import { mockApi, renderAt } from "./render";

afterEach(() => vi.useRealTimers());

/** A local date n days back: the page counts days in local time, so a UTC date is a day off just after midnight. */
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const V2 = "66666666-6666-4666-8666-666666666666";
const inVessel = (id: string, name: string, vesselId: string, acquired: string) =>
  plant({
    id,
    name,
    acquired_at: acquired,
    species: { id: "monstera-deliciosa", common: "Monstera", latin: null },
    placement: {
      type: "vessel",
      vessel_id: vesselId,
      vessel_name: "x",
      location_id: ROOM.id,
      since: "2026-11-01T00:00:00Z",
    },
  });

function setup(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /api/locations": [ROOM],
    "GET /api/vessels": [
      vessel({ plant_count: 3 }),
      vessel({ id: V2, name: "Rooting jar", kind: "jar", medium: "water", plant_count: 1, active_batches: 0 }),
    ],
    "GET /api/seed-batches": [
      batch({
        sown_at: daysAgo(34),
        sown_count: 12,
        counts: [{ time: "2026-11-01T10:00:00Z", sprouted: 7, alive: 7 }],
        remaining: 5,
      }),
    ],
    "GET /api/plants": [
      inVessel("a", "Dragon 1", VESSEL_ID, daysAgo(30)),
      inVessel("b", "Dragon 2", VESSEL_ID, daysAgo(30)),
      inVessel("c", "Chili 1", VESSEL_ID, daysAgo(18)),
      inVessel("d", "Monstera cutting", V2, daysAgo(15)),
    ],
    "GET /api/species": species,
    ...extra,
  });
}

describe("Propagate", () => {
  it("a batch shows its progress", async () => {
    setup();
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    expect(await screen.findByText("7 of 12 sprouted")).toBeInTheDocument();
    expect(screen.getByText("5 left to graduate")).toBeInTheDocument();
    expect(screen.getByText("day 34")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "7 of 12 seeds sprouted" })).toBeInTheDocument();
  });

  it("plants show as a row with a summary", async () => {
    setup();
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    const tray = await screen.findByRole("region", { name: "Cube tray" });
    expect(await within(tray).findByText("3 young plants")).toBeInTheDocument();
    expect(within(tray).getByRole("link", { name: "Dragon 1" })).toHaveAttribute("href", "/plants/a");
    expect(
      within(screen.getByRole("region", { name: "Rooting jar" })).getByText("Monstera cutting · day 15"),
    ).toBeInTheDocument();
  });

  it("new seed batch starts in that vessel", async () => {
    const calls = setup({
      "POST /api/seed-batches": (b: unknown) => ({ ...batch(), ...(b as object) }),
      "GET /api/packets": [packet()],
    });
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    const jar = await screen.findByRole("region", { name: "Rooting jar" });
    await userEvent.click(within(jar).getByRole("button", { name: strings.propagation.newBatch }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("combobox", { name: strings.propagation.vessel })).toBeNull();
    await userEvent.click(await within(dialog).findByRole("radio", { name: /Habanada/ }));
    await userEvent.click(within(dialog).getByRole("button", { name: strings.batch.sowN(8) }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ vessel_id: V2, packet_id: PACKET_ID }),
    );
  });

  it("an empty vessel says so", async () => {
    setup({
      "GET /api/vessels": [vessel({ plant_count: 0, active_batches: 0 })],
      "GET /api/seed-batches": [],
      "GET /api/plants": [],
    });
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    expect(await screen.findByText(strings.propagation.emptyVessel)).toBeInTheDocument();
  });

  it("vessel panels show their care pill", async () => {
    const today = new Date().toLocaleDateString("sv");
    const in3 = new Date(Date.now() + 3 * 86_400_000).toLocaleDateString("sv");
    setup({
      "GET /api/care/summary": {
        [`vessel:${VESSEL_ID}`]: { worst: { kind: "mist", state: "overdue", due: today }, due_count: 1, reading: null },
        [`vessel:${V2}`]: { worst: { kind: "change_water", state: "ok", due: in3 }, due_count: 0, reading: null },
      },
    });
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    const tray = await screen.findByRole("region", { name: "Cube tray" });
    expect(await within(tray).findByText("Mist today")).toHaveClass("badge-warn");
    expect(
      await within(screen.getByRole("region", { name: "Rooting jar" })).findByText("Change water in 3 d"),
    ).toHaveClass("badge-ok");
  });
});
