import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Propagation } from "../src/pages/Propagation";
import { strings } from "../src/strings";
import { AREA_ID, area, batch, PACKET_ID, packet, plant, ROOM, species, VESSEL_ID, vessel } from "./fixtures";
import { mockApi, renderAt } from "./render";

afterEach(() => vi.useRealTimers());

/** A local date n days back: the page counts days in local time, so a UTC date is a day off just after midnight. */
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const V2 = "66666666-6666-4666-8666-666666666666";
const V3 = "66666666-6666-4666-8666-666666666667";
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
    "GET /api/areas": [area()],
    "GET /api/vessels": [
      vessel({ plant_count: 3, area_id: AREA_ID, area_name: "Grow shelf" }),
      vessel({ id: V2, name: "Rooting jar", kind: "jar", medium: "water", plant_count: 1, active_batches: 0 }),
      vessel({ id: V3, name: "Old glass", kind: "glass", medium: "water", status: "archived", active_batches: 0 }),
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

  it("groups vessels by room and area in one column, with the group in a label", async () => {
    setup();
    const { container } = renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    const shelf = await screen.findByRole("region", { name: `${ROOM.name} · Grow shelf` });
    const rest = screen.getByRole("region", { name: ROOM.name });
    expect(within(shelf).getByRole("region", { name: "Cube tray" })).toBeInTheDocument();
    expect(within(rest).getByRole("region", { name: "Rooting jar" })).toBeInTheDocument();
    // The shelf comes first, the no-area run after it.
    expect(shelf.compareDocumentPosition(rest) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector(".masonry")).toBeNull();
  });

  it("a panel's meta line carries kind, medium and how many plants, and no room", async () => {
    setup();
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    const tray = await screen.findByRole("region", { name: "Cube tray" });
    expect(within(tray).getByText("Cube tray · Rockwool · 3 plants")).toBeInTheDocument();
    expect(within(tray).queryByRole("link", { name: "Dragon 1" })).toBeNull();
    expect(within(tray).queryByRole("button", { name: strings.propagation.newBatch })).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Rooting jar" })).getByText("Jar · Water · 1 plant"),
    ).toBeInTheDocument();
  });

  it("an empty vessel says Empty on its meta line", async () => {
    setup({
      "GET /api/vessels": [vessel({ plant_count: 0, active_batches: 0 })],
      "GET /api/seed-batches": [],
      "GET /api/plants": [],
    });
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    const tray = await screen.findByRole("region", { name: "Cube tray" });
    expect(within(tray).getByText(`Cube tray · Rockwool · ${strings.propagation.emptyMeta}`)).toBeInTheDocument();
  });

  it("archived vessels fold into one row at the end", async () => {
    const user = userEvent.setup();
    setup();
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    await screen.findByRole("region", { name: "Cube tray" });
    expect(screen.queryByRole("region", { name: "Old glass" })).toBeNull();
    const fold = screen.getByText(strings.propagation.archivedFold(1)).closest("details")!;
    expect(fold).not.toHaveAttribute("open");
    await user.click(screen.getByText(strings.propagation.archivedFold(1)));
    const row = within(fold).getByRole("link", { name: /Old glass/ });
    expect(row).toHaveAttribute("href", `/vessels/${V3}`);
    expect(row).toHaveTextContent(`Glass · ${ROOM.name}`);
  });

  it("no archived vessels, no fold", async () => {
    setup({ "GET /api/vessels": [vessel()] });
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    await screen.findByRole("region", { name: "Cube tray" });
    expect(screen.queryByText(/^Archived/)).toBeNull();
  });

  it("Add offers a vessel or a seed batch, and a seed batch starts in the vessel you pick", async () => {
    const user = userEvent.setup();
    const calls = setup({
      "POST /api/seed-batches": (b: unknown) => ({ ...batch(), ...(b as object) }),
      "GET /api/packets": [packet()],
    });
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    await screen.findByRole("region", { name: "Rooting jar" });
    await user.click(screen.getByRole("button", { name: strings.propagation.addVessel }));
    const menu = screen.getByRole("dialog", { name: strings.propagation.addMenuTitle });
    expect(within(menu).getByRole("button", { name: strings.propagation.addVesselItem })).toBeInTheDocument();
    await user.click(within(menu).getByRole("button", { name: strings.propagation.addBatchItem }));
    const dialog = await screen.findByRole("dialog", { name: strings.propagation.newBatchTitle });
    await user.selectOptions(within(dialog).getByRole("combobox", { name: strings.propagation.vessel }), V2);
    await user.click(await within(dialog).findByRole("radio", { name: /Habanada/ }));
    await user.click(within(dialog).getByRole("button", { name: strings.batch.sowN(8) }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ vessel_id: V2, packet_id: PACKET_ID }),
    );
  });

  it("Add › Vessel opens the vessel sheet", async () => {
    const user = userEvent.setup();
    setup();
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    await screen.findByRole("region", { name: "Rooting jar" });
    await user.click(screen.getByRole("button", { name: strings.propagation.addVessel }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: strings.propagation.addVesselItem }),
    );
    expect(await screen.findByRole("dialog", { name: strings.propagation.addVesselTitle })).toBeInTheDocument();
  });

  it("without active vessels the Add menu has no seed batch item", async () => {
    const user = userEvent.setup();
    setup({ "GET /api/vessels": [vessel({ status: "archived" })] });
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    await screen.findByText(strings.propagation.archivedFold(1));
    await user.click(screen.getByRole("button", { name: strings.propagation.addVessel }));
    const menu = screen.getByRole("dialog", { name: strings.propagation.addMenuTitle });
    expect(within(menu).queryByRole("button", { name: strings.propagation.addBatchItem })).toBeNull();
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
