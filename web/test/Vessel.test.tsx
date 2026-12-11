import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Vessel } from "../src/pages/Vessel";
import { strings } from "../src/strings";
import { photoEvent, ROOM, species, VESSEL_ID, vessel } from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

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

describe("Vessel photo strip", () => {
  const api = (events: unknown[]) =>
    mockApi({
      [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
      [`GET /api/vessels/${VESSEL_ID}/timeline`]: events,
      "GET /api/seed-batches": [],
      "GET /api/plants": [],
      "GET /api/species": species,
      "GET /api/locations": [ROOM],
    });
  const mine = (i: number) => photoEvent(i, { type: "vessel", id: VESSEL_ID });

  it.each([false, true])("shows its photos, with no Photo link in the strip (wide: %s)", async (wide) => {
    setWide(wide);
    api([mine(1), mine(2)]);
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    const section = await screen.findByRole("region", { name: "Photos" });
    expect(within(section).getAllByRole("button", { name: /^Shot \d$/ })).toHaveLength(2);
    expect(within(section).queryByRole("button", { name: "Photo" })).toBeNull();
    setWide(false);
  });

  it("has no Photos heading without photos", async () => {
    api([]);
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    await screen.findByRole("heading", { name: "Cube tray" });
    expect(screen.queryByRole("region", { name: "Photos" })).toBeNull();
  });

  it("links See all to the Gallery for its photos", async () => {
    api(Array.from({ length: 9 }, (_, i) => mine(i + 1)));
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    expect(await screen.findByRole("link", { name: "See all 9" })).toHaveAttribute(
      "href",
      `/gallery?vessel=${VESSEL_ID}`,
    );
  });
});
