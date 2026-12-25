import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Places } from "../src/pages/Places";
import { System } from "../src/pages/System";
import { strings } from "../src/strings";
import { AREA2_ID, area, plant, ROOM, SYS_ID, species, system, vessel } from "./fixtures";
import { setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

describe("Places", () => {
  it("the header button follows the tab", async () => {
    mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/species": species,
      "GET /api/products": [],
    });
    renderAt(<Places />, { path: "/places", url: "/places" });
    expect(await screen.findByRole("button", { name: strings.places.addRoom })).toBeInTheDocument();
    // The tabs wait for the settings to answer.
    await userEvent.click(await screen.findByRole("button", { name: strings.gear.shelf.tabs.shelf }));
    expect(await screen.findByRole("button", { name: strings.gear.shelf.add })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings.places.addRoom })).toBeNull();
  });

  it("an install without a room offers Add room right in the empty box", async () => {
    mockApi({
      "GET /api/locations": [],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/species": species,
    });
    renderAt(<Places />, { path: "/places", url: "/places" });
    const box = (await screen.findByText(strings.places.noRooms)).closest(".empty-box") as HTMLElement;
    await userEvent.click(within(box).getByRole("button", { name: strings.places.addRoom }));
    expect(await screen.findByRole("textbox", { name: strings.places.roomName })).toBeInTheDocument();
  });

  it("places cards show plain status", async () => {
    mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/systems": [
        system(),
        system({ id: "44444444-4444-4444-8444-444444444444", name: "Kratky jar", status: "commissioning" }),
      ],
      "GET /api/plants": [],
      "GET /api/species": species,
    });
    renderAt(<Places />, { path: "/places", url: "/places" });
    const tote = await screen.findByRole("link", { name: /DWC tote A/ });
    expect(within(tote).getByText(strings.places.status.ok)).toBeInTheDocument();
    expect(
      within(screen.getByRole("link", { name: /Kratky jar/ })).getByText(strings.places.status.leakTest),
    ).toBeInTheDocument();
    expect(within(tote).queryByText(/R1C1/)).toBeNull();
  });

  it("long names wrap instead of truncating", async () => {
    const long = "A very long system name that goes on and on";
    mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/systems": [system({ name: long })],
      "GET /api/plants": [],
      "GET /api/species": species,
    });
    renderAt(<Places />, { path: "/places", url: "/places" });
    const card = await screen.findByRole("link", { name: new RegExp(long) });
    expect(card).toHaveClass("place-card");
    expect(within(card).getByText(long)).not.toHaveClass("ellipsis");
  });

  it("test systems (developer mode) are marked TEST", async () => {
    mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/systems": [
        system({ name: "Test bucket", is_test: true }),
        system({ id: "44444444-4444-4444-8444-444444444444", name: "Real tote" }),
      ],
      "GET /api/plants": [],
      "GET /api/species": species,
    });
    renderAt(<Places />, { path: "/places", url: "/places" });
    expect(await screen.findByRole("link", { name: /Test bucket/ })).toHaveTextContent(strings.nodes.testBadge);
    expect(screen.getByRole("link", { name: /Real tote/ })).not.toHaveTextContent(strings.nodes.testBadge);
  });
});

describe("Places care status", () => {
  it("places cards show the last reading and the worst care state", async () => {
    const yesterday = new Date(Date.now() - 86_400_000).toLocaleDateString("sv");
    mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/systems": [system()],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/species": species,
      "GET /api/care/summary": {
        [`system:${SYS_ID}`]: {
          worst: { kind: "reading", state: "overdue", due: yesterday },
          due_count: 2,
          reading: { ph: 6.1, ec: 2.6, time: new Date(Date.now() - 4 * 86_400_000).toISOString() },
        },
      },
    });
    renderAt(<Places />, { path: "/places", url: "/places" });
    const card = await screen.findByRole("link", { name: /DWC tote A/ });
    expect(await within(card).findByText("pH 6.1 · EC 2.6 · 4 d ago")).toBeInTheDocument();
    expect(within(card).getByText("Reading 1 d late · +1 more")).toHaveClass("tone-warn");
  });
});

describe("Places panels", () => {
  const ROOM_B = { ...ROOM, id: "66666666-6666-4666-8666-666666666666", name: "B" };
  const ROOM_C = { ...ROOM, id: "77777777-7777-4777-8777-777777777777", name: "C" };
  const base = () => ({
    "GET /api/locations": [ROOM, ROOM_B, ROOM_C],
    "GET /api/systems": [
      system(),
      system({ id: "44444444-4444-4444-8444-444444444444", name: "Tower" }),
      system({ id: "99999999-9999-4999-8999-999999999999", name: "Old tote", status: "retired" }),
    ],
    "GET /api/vessels": [vessel({ location_id: ROOM_B.id, name: "Rooting jar", plant_count: 1, active_batches: 0 })],
    "GET /api/plants": [
      plant(),
      plant({ id: "p2", name: "Reaper" }),
      plant({
        id: "p3",
        name: "Cutting",
        placement: {
          type: "vessel",
          vessel_id: "55555555-5555-4555-8555-555555555555",
          vessel_name: "Rooting jar",
          location_id: ROOM_B.id,
          since: "2026-11-01T00:00:00Z",
        },
      }),
    ],
    "GET /api/species": species,
    "GET /api/areas": [area(), area({ id: AREA2_ID, name: "Windowsill", kind: "windowsill", sort: 1 })],
  });

  it("a room panel counts its areas first, and a room without areas reads as before", async () => {
    mockApi(base());
    renderAt(<Places />, { path: "/places", url: "/places" });
    const spare = await screen.findByRole("region", { name: ROOM.name });
    expect(await within(spare).findByText("2 areas · 2 systems · 2 plants")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "B" })).getByText("1 vessel · 1 plant")).toBeInTheDocument();
  });

  it("header counts rooms, systems, vessels and plants", async () => {
    setWide(true);
    mockApi(base());
    renderAt(<Places />, { path: "/places", url: "/places" });
    expect(await screen.findByText("3 rooms · 2 systems · 1 vessel · 3 plants")).toBeInTheDocument();
    expect(screen.queryByText("Old tote")).toBeNull();
  });

  it("a room with only a vessel is not empty", async () => {
    mockApi(base());
    renderAt(<Places />, { path: "/places", url: "/places" });
    const b = await screen.findByRole("region", { name: "B" });
    expect(await within(b).findByText("Rooting jar")).toBeInTheDocument();
    expect(within(b).getByText(strings.places.vesselTag)).toBeInTheDocument();
    expect(within(b).queryByText(strings.places.emptyRoom)).toBeNull();
    expect(within(screen.getByRole("region", { name: "C" })).getByText(strings.places.emptyRoom)).toBeInTheDocument();
  });

  it("add room shows the room before the server answers", async () => {
    mockApi({ ...base(), "POST /api/locations": () => new Promise(() => {}) });
    renderAt(<Places />, { path: "/places", url: "/places" });
    await userEvent.click(await screen.findByRole("button", { name: strings.places.addRoom }));
    await userEvent.type(screen.getByRole("textbox", { name: strings.places.roomName }), "Balcony");
    await userEvent.click(screen.getByRole("button", { name: strings.places.saveRoom }));
    expect(await screen.findByRole("region", { name: "Balcony" })).toBeInTheDocument();
    // The sheet closes at once so the new room is in plain view.
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a refused room name rolls back with the message", async () => {
    mockApi({ ...base(), "POST /api/locations": () => httpError(409, "A room called Balcony already exists.") });
    renderAt(<Places />, { path: "/places", url: "/places" });
    await userEvent.click(await screen.findByRole("button", { name: strings.places.addRoom }));
    await userEvent.type(screen.getByRole("textbox", { name: strings.places.roomName }), "Balcony");
    await userEvent.click(screen.getByRole("button", { name: strings.places.saveRoom }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText("A room called Balcony already exists.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Balcony" })).toBeNull();
    expect(within(dialog).getByRole("textbox", { name: strings.places.roomName })).toHaveValue("Balcony");
  });
});

describe("System page", () => {
  it("system page shows plants on the lid map", async () => {
    mockApi({ [`GET /api/systems/${SYS_ID}`]: system(), "GET /api/plants": [plant()], "GET /api/species": species });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });
    expect(await screen.findByRole("link", { name: "Habanero 1 · Row 1 · spot 1" })).toHaveAttribute(
      "href",
      `/plants/${plant().id}`,
    );
    expect(screen.getByText("1 of 6 spots used")).toBeInTheDocument();
  });

  it("system actions live in the menu", async () => {
    const user = userEvent.setup();
    mockApi({ [`GET /api/systems/${SYS_ID}`]: system(), "GET /api/plants": [], "GET /api/species": species });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });
    await user.click(await screen.findByRole("button", { name: strings.system.menu }));
    await user.click(screen.getByRole("button", { name: strings.retire.action }));
    const question = screen.getByRole("dialog", { name: strings.retire.action });
    expect(question).toHaveTextContent(strings.retire.confirm);
    await user.click(within(question).getByRole("button", { name: strings.actions.cancel }));
    expect(screen.queryByRole("dialog", { name: strings.retire.action })).toBeNull();
  });

  it("retiring that fails says why and keeps the question open", async () => {
    const user = userEvent.setup();
    mockApi({
      [`GET /api/systems/${SYS_ID}`]: system(),
      "GET /api/plants": [],
      "GET /api/species": species,
      [`POST /api/systems/${SYS_ID}/retire`]: () => {
        throw new TypeError("offline");
      },
    });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });
    await user.click(await screen.findByRole("button", { name: strings.system.menu }));
    await user.click(screen.getByRole("button", { name: strings.retire.action }));
    await user.click(screen.getByRole("button", { name: strings.retire.yes }));
    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toBeInTheDocument();
  });

  describe("search", () => {
    const base = (over: Record<string, unknown> = {}) =>
      mockApi({
        "GET /api/locations": [ROOM],
        "GET /api/systems": [
          system(),
          system({ id: "44444444-4444-4444-8444-444444444444", name: "Kratky jar", aliases: ["Basil jar"] }),
        ],
        "GET /api/vessels": [vessel()],
        "GET /api/areas": [area()],
        "GET /api/plants": [],
        "GET /api/species": species,
        ...over,
      });

    it("shows a search field once there are four things, and filters by name or other name", async () => {
      base();
      renderAt(<Places />, { path: "/places", url: "/places" });
      const field = await screen.findByRole("searchbox", { name: strings.places.search });
      await userEvent.type(field, "basil");
      const list = await screen.findByRole("list", { name: strings.places.search });
      expect(within(list).getByText("Kratky jar")).toBeInTheDocument();
      expect(within(list).getByText(strings.search.alsoCalled("Basil jar"))).toBeInTheDocument();
      expect(within(list).queryByText("DWC tote A")).toBeNull();
      await userEvent.clear(field);
      await userEvent.type(field, "grow");
      expect(
        within(await screen.findByRole("list", { name: strings.places.search })).getByText("Grow shelf"),
      ).toBeInTheDocument();
      await userEvent.clear(field);
      expect(screen.queryByRole("list", { name: strings.places.search })).toBeNull();
      expect(await screen.findByRole("link", { name: /DWC tote A/ })).toBeInTheDocument();
    });

    it("says so when nothing matches", async () => {
      base();
      renderAt(<Places />, { path: "/places", url: "/places" });
      await userEvent.type(await screen.findByRole("searchbox", { name: strings.places.search }), "zzz");
      expect(await screen.findByText(strings.places.noMatch("zzz"))).toBeInTheDocument();
    });

    it("is not there with fewer than four things", async () => {
      base({ "GET /api/systems": [system()], "GET /api/vessels": [], "GET /api/areas": [] });
      renderAt(<Places />, { path: "/places", url: "/places" });
      await screen.findByRole("link", { name: /DWC tote A/ });
      expect(screen.queryByRole("searchbox")).toBeNull();
    });
  });
});
