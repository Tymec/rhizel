import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Vessel } from "../src/pages/Vessel";
import { strings } from "../src/strings";
import { AREA_ID, AREA2_ID, area, ROOM, species, VESSEL_ID, vessel } from "./fixtures";
import { mockApi, renderAt } from "./render";

const OTHER = { ...ROOM, id: "66666666-6666-4666-8666-666666666666", name: "Attic" };
const shelf = area();
const sill = area({ id: AREA2_ID, name: "Windowsill", kind: "windowsill", sort: 1 });

function openEdit(v = vessel(), areasByRoom: Record<string, unknown[]> = { [ROOM.id]: [shelf, sill] }) {
  const calls = mockApi({
    [`GET /api/vessels/${VESSEL_ID}`]: v,
    "GET /api/seed-batches": [],
    "GET /api/plants": [],
    "GET /api/species": species,
    "GET /api/locations": [ROOM, OTHER],
    "GET /api/areas": (_b: unknown, url: URL) => areasByRoom[url.searchParams.get("location_id") ?? ""] ?? [],
    [`PATCH /api/vessels/${VESSEL_ID}`]: v,
    "POST /api/areas": area({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", name: "Floor spot", kind: "floor" }),
  });
  renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
  return calls;
}
const patchBody = (calls: { method: string; body: unknown }[]) => calls.find((c) => c.method === "PATCH")?.body;

describe("Vessel page: the Area field", () => {
  it("picks another area and sends area_id with the usual fields", async () => {
    const user = userEvent.setup();
    const calls = openEdit();
    await user.click(await screen.findByRole("button", { name: strings.propagation.edit }));
    await user.selectOptions(await screen.findByLabelText(strings.areas.field), AREA2_ID);
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(patchBody(calls)).toEqual({ name: "Cube tray", location_id: ROOM.id, area_id: AREA2_ID }),
    );
  });

  it("changing the room resets Area to No area and sends no area_id", async () => {
    const user = userEvent.setup();
    const calls = openEdit(vessel({ area_id: AREA_ID, area_name: "Grow shelf" }), {
      [ROOM.id]: [shelf, sill],
      [OTHER.id]: [area({ id: "ffffffff-ffff-4fff-8fff-ffffffffffff", location_id: OTHER.id, name: "Rafter" })],
    });
    await user.click(await screen.findByRole("button", { name: strings.propagation.edit }));
    const field = await screen.findByLabelText(strings.areas.field);
    expect(field).toHaveValue(AREA_ID);
    await user.selectOptions(screen.getByLabelText(strings.propagation.room), OTHER.id);
    expect(await screen.findByLabelText(strings.areas.field)).toHaveValue("");
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(patchBody(calls)).toEqual({ name: "Cube tray", location_id: OTHER.id }));
  });

  it("taking it out of an area sends area_id null", async () => {
    const user = userEvent.setup();
    const calls = openEdit(vessel({ area_id: AREA_ID, area_name: "Grow shelf" }));
    await user.click(await screen.findByRole("button", { name: strings.propagation.edit }));
    await user.selectOptions(await screen.findByLabelText(strings.areas.field), "");
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(patchBody(calls)).toEqual({ name: "Cube tray", location_id: ROOM.id, area_id: null }));
  });

  it("a room without areas shows no Area field", async () => {
    const user = userEvent.setup();
    openEdit(vessel(), {});
    await user.click(await screen.findByRole("button", { name: strings.propagation.edit }));
    await screen.findByLabelText(strings.propagation.vesselName);
    expect(screen.queryByLabelText(strings.areas.field)).toBeNull();
  });

  it("New area... opens Add area and saving it selects the new area", async () => {
    const user = userEvent.setup();
    const calls = openEdit();
    await user.click(await screen.findByRole("button", { name: strings.propagation.edit }));
    await user.selectOptions(await screen.findByLabelText(strings.areas.field), "__new");
    const add = await screen.findByRole("dialog", { name: strings.areas.addTitle });
    await user.type(within(add).getByLabelText(strings.areas.name), "Floor spot");
    await user.click(within(add).getByRole("button", { name: strings.areas.add }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/areas")).toBe(true));
    // The vessel's own form was not submitted by the nested sheet.
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: strings.areas.addTitle })).toBeNull());
    await waitFor(() =>
      expect(screen.getByLabelText(strings.areas.field)).toHaveValue("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"),
    );
  });
});

describe("Vessel page", () => {
  it("edits the name and moves it to another room", async () => {
    const user = userEvent.setup();
    const other = { ...ROOM, id: "66666666-6666-4666-8666-666666666666", name: "Attic" };
    const calls = mockApi({
      [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
      "GET /api/seed-batches": [],
      "GET /api/plants": [],
      "GET /api/species": species,
      "GET /api/locations": [ROOM, other],
      [`PATCH /api/vessels/${VESSEL_ID}`]: vessel({ name: "Tray 2", location_id: other.id }),
    });
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    await user.click(await screen.findByRole("button", { name: strings.propagation.edit }));
    const name = screen.getByLabelText(strings.propagation.vesselName);
    await user.clear(name);
    await user.type(name, "Tray 2");
    await user.selectOptions(await screen.findByLabelText(strings.propagation.room), other.id);
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Tray 2", location_id: other.id }),
    );
  });
});

describe("Vessel page care", () => {
  it("vessel page shows its care tiles and reminders", async () => {
    const today = new Date().toLocaleDateString("sv");
    mockApi({
      [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
      "GET /api/seed-batches": [],
      "GET /api/plants": [],
      "GET /api/species": species,
      "GET /api/care/status": [
        {
          scope: { type: "vessel", id: VESSEL_ID, name: "Cube tray" },
          kinds: [
            {
              kind: "mist",
              rule_id: "r1",
              every_days: 1,
              learned: false,
              text: null,
              last_done: today,
              due: null,
              state: "soon",
            },
          ],
        },
      ],
      "GET /api/care/rules": [
        {
          id: "r1",
          scope_type: "vessel",
          scope_id: VESSEL_ID,
          kind: "mist",
          every_days: 1,
          learn: false,
          text: null,
          enabled: true,
          source: "template",
        },
      ],
      [`GET /api/vessels/${VESSEL_ID}/timeline`]: [],
    });
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    expect(await screen.findByRole("button", { name: /^Mist/ })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: strings.reminders.title })).toHaveTextContent(
      strings.care.every(1),
    );
  });
});

describe("Vessel money card", () => {
  it("shows the place card with what passed on to its batch", async () => {
    mockApi({
      [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
      "GET /api/seed-batches": [],
      "GET /api/plants": [],
      "GET /api/species": species,
      "GET /api/costs/scope": (_b: unknown, url: URL) => {
        expect(url.searchParams.get("type")).toBe("vessel");
        return {
          month_minor: 900,
          lifetime_minor: 900,
          gave_back_minor: 0,
          passed_on: { month_minor: 900, lifetime_minor: 900, plants: 0, batches: 1 },
          parts: [],
          month_parts: [],
          since: "2026-11-10",
          badge: null,
        };
      },
    });
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    const card = await screen.findByRole("region", { name: strings.costs.money.title });
    expect(card).toHaveTextContent("All of it is on its 1 batch.");
  });
});
