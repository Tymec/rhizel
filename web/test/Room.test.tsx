import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Room } from "../src/pages/Room";
import { strings } from "../src/strings";
import {
  AREA_ID,
  AREA2_ID,
  area,
  equipment,
  ROOM,
  SYS_ID,
  settingsFixture,
  system,
  VESSEL_ID,
  vessel,
} from "./fixtures";
import { setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

function api(extra: Record<string, unknown> = {}) {
  return mockApi({
    [`GET /api/locations/${ROOM.id}`]: ROOM,
    "GET /api/racks": [],
    "GET /api/systems": [],
    "GET /api/vessels": [],
    "GET /api/equipment": [],
    "GET /api/areas": [],
    ...extra,
  });
}
const open = () => renderAt(<Room />, { path: "/places/:locationId", url: `/places/${ROOM.id}` });

describe("Room page", () => {
  it("an empty room can be deleted after a confirm", async () => {
    const user = userEvent.setup();
    const calls = api({ [`DELETE /api/locations/${ROOM.id}`]: undefined });
    open();
    await user.click(await screen.findByRole("button", { name: strings.places.deleteRoom }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await user.click(screen.getByRole("button", { name: strings.places.deleteRoomConfirm }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "DELETE" && c.path === `/api/locations/${ROOM.id}`)).toBe(true),
    );
    expect(await screen.findByText("elsewhere")).toBeInTheDocument();
  });

  it("a room with systems explains instead of offering delete", async () => {
    api({ "GET /api/systems": [system()] });
    open();
    expect(await screen.findByText(strings.places.deleteRoomBlocked)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings.places.deleteRoom })).toBeNull();
  });

  it("shows the server's reason when the delete is refused", async () => {
    const user = userEvent.setup();
    mockApi({
      [`GET /api/locations/${ROOM.id}`]: ROOM,
      "GET /api/racks": [],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/equipment": [],
      "GET /api/areas": [],
    });
    const fetchMock = vi.mocked(fetch);
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) =>
      init?.method === "DELETE"
        ? new Response(
            JSON.stringify({ error: { code: "conflict", message: "This room still has racks, systems or vessels" } }),
            {
              status: 409,
              headers: { "content-type": "application/json" },
            },
          )
        : real(input, init),
    );
    open();
    await user.click(await screen.findByRole("button", { name: strings.places.deleteRoom }));
    await user.click(screen.getByRole("button", { name: strings.places.deleteRoomConfirm }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This room still has racks");
  });

  it("lists the room's vessels, so a room with only trays doesn't look empty", async () => {
    api({ "GET /api/vessels": [vessel()] });
    open();
    expect(await screen.findByRole("link", { name: /Cube tray/ })).toHaveAttribute("href", `/vessels/${VESSEL_ID}`);
    expect(screen.getByText(strings.places.deleteRoomBlocked)).toBeInTheDocument();
  });

  const addMenu = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole("button", { name: strings.roomPage.add }));
    return screen.getByRole("dialog", { name: strings.roomPage.addTitle });
  };

  it("adds a rack from the Add menu", async () => {
    const user = userEvent.setup();
    const calls = api({
      "POST /api/racks": { id: "r1", location_id: ROOM.id, name: "Shelf" },
      "GET /api/systems": [system()],
    });
    open();
    const menu = await addMenu(user);
    await user.click(within(menu).getByRole("button", { name: strings.roomPage.addRack }));
    await user.type(screen.getByLabelText(strings.places.rackName), "Shelf");
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({ location_id: ROOM.id, name: "Shelf" }),
    );
  });

  it("Add > System links to the new-system page with this room", async () => {
    const user = userEvent.setup();
    api({ "GET /api/systems": [system()] });
    open();
    const menu = await addMenu(user);
    expect(within(menu).getByRole("link", { name: new RegExp(strings.roomPage.addSystem) })).toHaveAttribute(
      "href",
      `/systems/new?location_id=${ROOM.id}`,
    );
  });

  it("Add > Area opens the area sheet", async () => {
    const user = userEvent.setup();
    api({ "GET /api/systems": [system()] });
    open();
    const menu = await addMenu(user);
    await user.click(within(menu).getByRole("button", { name: new RegExp(strings.roomPage.addArea) }));
    expect(await screen.findByRole("dialog", { name: strings.areas.addTitle })).toBeInTheDocument();
  });

  it("Add > Vessel opens the vessel sheet with this room chosen", async () => {
    const user = userEvent.setup();
    api({ "GET /api/systems": [system()], "GET /api/locations": [ROOM] });
    open();
    const menu = await addMenu(user);
    await user.click(within(menu).getByRole("button", { name: strings.roomPage.addVessel }));
    const dialog = await screen.findByRole("dialog", { name: strings.propagation.addVesselTitle });
    expect(within(dialog).getByLabelText(strings.propagation.room)).toHaveValue(ROOM.id);
  });

  it("Add > Equipment opens the equipment sheet", async () => {
    const user = userEvent.setup();
    api({ "GET /api/systems": [system()] });
    open();
    const menu = await addMenu(user);
    await user.click(within(menu).getByRole("button", { name: strings.roomPage.addEquipment }));
    expect(await screen.findByRole("dialog", { name: strings.gear.equipment.add })).toBeInTheDocument();
  });

  it("a room with systems has no + Add system on its headings", async () => {
    api({ "GET /api/systems": [system()] });
    open();
    await screen.findByRole("link", { name: /DWC tote A/ });
    expect(screen.queryByText(strings.places.addSystem)).toBeNull();
  });

  it("an empty room shows one next step and no header Add", async () => {
    const user = userEvent.setup();
    api();
    open();
    expect(await screen.findByText(strings.roomPage.emptyBody)).toBeInTheDocument();
    // The subtitle and the block both say it.
    expect(screen.getAllByText(strings.roomPage.emptyTitle)).toHaveLength(2);
    expect(screen.queryByRole("button", { name: strings.roomPage.add })).toBeNull();
    await user.click(screen.getByRole("button", { name: strings.roomPage.emptyAdd }));
    expect(screen.getByRole("dialog", { name: strings.roomPage.addTitle })).toBeInTheDocument();
  });
});

describe("Room money card", () => {
  afterEach(() => setWide(false));
  const money = {
    month_minor: 1413,
    lifetime_minor: 5810,
    gave_back_minor: 0,
    passed_on: null,
    parts: [],
    month_parts: [{ part: "electricity", minor: 1413, detail: { names: ["LED"], more: 0, via: null, batches: [] } }],
    since: "2026-09-02",
    badge: null,
  };

  it("phone: the place card for the room", async () => {
    const calls = api({ "GET /api/costs/scope": money, "GET /api/systems": [system()] });
    open();
    expect(await screen.findByRole("region", { name: strings.costs.money.title })).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/api/costs/scope")).toBeDefined();
  });

  it("wide: the card sits in the right column", async () => {
    setWide(true);
    api({ "GET /api/costs/scope": money, "GET /api/systems": [system()] });
    const view = open();
    const card = await screen.findByRole("region", { name: strings.costs.money.title });
    const right = view.container.querySelector(".room-cols > .stack:last-child") as HTMLElement;
    expect(within(right).getByRole("region", { name: strings.costs.money.title })).toBe(card);
  });
});

describe("Room with areas", () => {
  afterEach(() => setWide(false));
  const RACK = { id: "rrrrrrrr-rrrr-4rrr-8rrr-rrrrrrrrrrrr", location_id: ROOM.id, name: "Shelf rack" };
  const sill = area({ id: AREA2_ID, name: "Windowsill", kind: "windowsill", sort: 1 });
  const withAreas = (extra: Record<string, unknown> = {}) =>
    api({
      "GET /api/areas": [area(), sill],
      "GET /api/systems": [system({ area_id: AREA_ID, area_name: "Grow shelf", rack_id: RACK.id })],
      "GET /api/vessels": [vessel()],
      "GET /api/racks": [RACK],
      ...extra,
    });

  it("groups things under their areas, then Not in an area", async () => {
    const user = userEvent.setup();
    withAreas();
    open();
    const shelf = await screen.findByRole("region", { name: "Grow shelf" });
    const win = screen.getByRole("region", { name: "Windowsill" });
    const none = screen.getByRole("region", { name: strings.areas.notInArea });
    const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(shelf, win) && follows(win, none)).toBe(true);
    expect(within(shelf).getByRole("link", { name: /DWC tote A/ })).toHaveTextContent("Shelf rack");
    expect(within(none).getByRole("link", { name: /Cube tray/ })).toBeInTheDocument();
    expect(within(win).getByText(strings.areas.emptyArea)).toBeInTheDocument();
    expect(screen.getByText("2 areas · 1 system · 1 vessel")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: strings.places.freeStanding })).toBeNull();
    await user.click(within(shelf).getByRole("button", { name: strings.areas.edit }));
    expect(await screen.findByRole("dialog", { name: strings.areas.editTitle })).toBeInTheDocument();
  });

  it("wide: Equipment, Money and Racks sit in the right column, in that order", async () => {
    setWide(true);
    withAreas({
      "GET /api/costs/scope": {
        month_minor: 1413,
        lifetime_minor: 5810,
        gave_back_minor: 0,
        passed_on: null,
        parts: [],
        month_parts: [],
        since: "2026-09-02",
        badge: null,
      },
    });
    const view = open();
    await screen.findByRole("region", { name: "Grow shelf" });
    const right = view.container.querySelector(".room-cols > .stack:last-child") as HTMLElement;
    const names = await waitFor(() => {
      const found = within(right).getAllByRole("region");
      expect(found).toHaveLength(3);
      return found.map((r) => r.getAttribute("aria-label") ?? r.querySelector("h2")?.textContent);
    });
    expect(names).toEqual([strings.gear.equipment.card, strings.costs.money.title, strings.roomPage.racks]);
    expect(within(right).getByText("Shelf rack")).toBeInTheDocument();
  });

  it("scrolls to the area named in the link", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    withAreas();
    renderAt(<Room />, { path: "/places/:locationId", url: `/places/${ROOM.id}#area-${AREA2_ID}` });
    await screen.findByRole("region", { name: "Windowsill" });
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(scroll.mock.contexts[0]).toBe(screen.getByRole("region", { name: "Windowsill" }));
  });

  it("puts the area back in place when the page's slide-in ends, until the grower touches the page", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect = disconnect;
      },
    );
    try {
      withAreas();
      renderAt(<Room />, { path: "/places/:locationId", url: `/places/${ROOM.id}#area-${AREA2_ID}` });
      await waitFor(() => expect(scroll).toHaveBeenCalled());
      const before = scroll.mock.calls.length;
      window.dispatchEvent(new Event("animationend"));
      expect(scroll).toHaveBeenCalledTimes(before + 1);
      window.dispatchEvent(new Event("keydown"));
      window.dispatchEvent(new Event("animationend"));
      expect(scroll).toHaveBeenCalledTimes(before + 1);
      expect(disconnect).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a room with no areas still has Free-standing", async () => {
    api({ "GET /api/systems": [system()] });
    open();
    expect(await screen.findByRole("region", { name: strings.places.freeStanding })).toBeInTheDocument();
  });

  it("a failed areas load leaves the room as a room without areas", async () => {
    api({ "GET /api/areas": httpError(500, "boom", "internal"), "GET /api/systems": [system()] });
    open();
    expect(await screen.findByRole("region", { name: strings.places.freeStanding })).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("Room page folds on the phone", () => {
  afterEach(() => setWide(false));
  const RACK = { id: "rrrrrrrr-rrrr-4rrr-8rrr-rrrrrrrrrrrr", location_id: ROOM.id, name: "Shelf rack" };
  const gear = [
    equipment({ serves: [{ type: "system", id: SYS_ID, name: "DWC tote A" }] }),
    equipment({
      id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc2",
      name: "Air pump",
      kind: "air_pump",
      watts: 3,
      hours_per_day: 24,
    }),
    equipment({
      id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc3",
      name: "Clip fan",
      kind: "fan",
      watts: 10,
      hours_per_day: 16,
    }),
    equipment({
      id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc4",
      name: "Old lamp",
      watts: 60,
      status: "retired",
      retired_at: "2026-11-20T00:00:00Z",
    }),
  ];
  const money = {
    month_minor: 790,
    lifetime_minor: 5810,
    gave_back_minor: 0,
    passed_on: null,
    parts: [],
    month_parts: [],
    equipment: [],
    since: "2026-09-02",
    badge: null,
  };
  const folded = (extra: Record<string, unknown> = {}) =>
    api({
      "GET /api/areas": [area()],
      "GET /api/systems": [system({ area_id: AREA_ID, area_name: "Grow shelf" })],
      "GET /api/racks": [RACK],
      "GET /api/equipment": gear,
      "GET /api/costs/scope": money,
      ...extra,
    });
  const fold = (view: { container: HTMLElement }, label: string) => {
    const found = [...view.container.querySelectorAll<HTMLDetailsElement>("details.room-fold")].find(
      (d) => d.querySelector("summary > span")?.textContent === label,
    );
    if (!found) throw new Error(`no fold ${label}`);
    return found;
  };

  it("folds Equipment, Money and Racks under About this room, with a count on each", async () => {
    const user = userEvent.setup();
    folded();
    const view = open();
    await screen.findByRole("region", { name: "Grow shelf" });
    expect(screen.queryByRole("heading", { name: strings.gear.equipment.card })).toBeNull();
    expect(screen.getByText(strings.roomPage.about)).toBeInTheDocument();
    const eq = await waitFor(() => {
      const d = fold(view, strings.roomPage.equipment);
      expect(d).toHaveTextContent(strings.gear.equipment.total(3, 58));
      return d;
    });
    expect(eq.open).toBe(false);
    await user.click(eq.querySelector("summary") as HTMLElement);
    expect(within(eq).getByRole("button", { name: /LED panel/ })).toBeInTheDocument();
    expect(within(eq).getByText(strings.roomPage.stopped(1))).toBeInTheDocument();
    await user.click(within(eq).getByRole("button", { name: strings.gear.equipment.add }));
    expect(await screen.findByRole("dialog", { name: strings.gear.equipment.add })).toBeInTheDocument();
  });

  it("Money and Racks folds say this month and how many racks, without nesting a card", async () => {
    folded();
    const view = open();
    await screen.findByRole("region", { name: "Grow shelf" });
    const m = await waitFor(() => {
      const d = fold(view, strings.roomPage.money);
      expect(d).toHaveTextContent(strings.roomPage.moneyMonth("$7.90"));
      return d;
    });
    expect(within(m).getByRole("link", { name: strings.costs.money.seeInCosts })).toBeInTheDocument();
    const racks = fold(view, strings.roomPage.racks);
    expect(racks).toHaveTextContent("Shelf rack");
    expect(view.container.querySelectorAll(".room-fold .kit-card, .room-fold .card")).toHaveLength(0);
  });

  it("with Costs off there is no Money fold", async () => {
    folded({ "GET /api/settings": settingsFixture({ currency: "USD", extras: { costs: false } }) });
    const view = open();
    await screen.findByRole("region", { name: "Grow shelf" });
    await waitFor(() => expect(fold(view, strings.roomPage.racks)).toBeDefined());
    expect(() => fold(view, strings.roomPage.money)).toThrow();
  });

  it("a room without areas has no folds", async () => {
    folded({ "GET /api/areas": [] });
    const view = open();
    await screen.findByRole("heading", { name: strings.gear.equipment.card });
    expect(view.container.querySelector(".room-fold")).toBeNull();
  });
});

describe("Room select mode and moving things", () => {
  afterEach(() => {
    onlineManager.setOnline(true);
  });
  const sill = area({ id: AREA2_ID, name: "Windowsill", kind: "windowsill", sort: 1 });
  const selecting = (extra: Record<string, unknown> = {}) =>
    api({
      "GET /api/areas": [area(), sill],
      "GET /api/systems": [system({ area_id: AREA_ID, area_name: "Grow shelf" })],
      "GET /api/vessels": [vessel()],
      ...extra,
    });
  const start = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole("button", { name: strings.roomPage.actions }));
    await user.click(screen.getByRole("button", { name: strings.roomPage.moveThings }));
  };

  it("a room without areas has the more menu with only Edit room", async () => {
    const user = userEvent.setup();
    api({ "GET /api/systems": [system()] });
    open();
    await user.click(await screen.findByRole("button", { name: strings.roomPage.actions }));
    expect(screen.getByRole("button", { name: strings.roomPage.editRoom })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings.roomPage.moveThings })).toBeNull();
  });

  it("an empty room can be renamed too, and has no Add button in the header", async () => {
    const user = userEvent.setup();
    const calls = api({ [`PATCH /api/locations/${ROOM.id}`]: (body: { name: string }) => ({ ...ROOM, ...body }) });
    open();
    expect(await screen.findByText(strings.roomPage.emptyBody)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings.roomPage.add })).toBeNull();
    await user.click(screen.getByRole("button", { name: strings.roomPage.actions }));
    expect(screen.queryByRole("button", { name: strings.roomPage.moveThings })).toBeNull();
    await user.click(screen.getByRole("button", { name: strings.roomPage.editRoom }));
    const dialog = await screen.findByRole("dialog", { name: strings.roomPage.editRoom });
    const name = within(dialog).getByLabelText(strings.places.roomName);
    await user.clear(name);
    await user.type(name, "Seed room");
    await user.click(within(dialog).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Seed room" }));
  });

  it("ticks things, counts them and moves them to an area with one toast", async () => {
    const user = userEvent.setup();
    const calls = selecting({
      "POST /api/areas/move": { area: sill, count: 2 },
      "GET /api/systems": [system()],
    });
    open();
    await start(user);
    expect(screen.getByText(strings.areas.pickHint)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings.roomPage.add })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "DWC tote A" }));
    await user.click(screen.getByRole("checkbox", { name: "Cube tray" }));
    expect(screen.getByText(strings.areas.selected(2))).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: strings.areas.move }));
    const dialog = await screen.findByRole("dialog", { name: strings.areas.moveTitle(2) });
    const go = within(dialog).getByRole("button", { name: strings.areas.move });
    expect(go).toBeDisabled();
    // The area choices are one named group for screen readers.
    const group = within(dialog).getByRole("group", { name: strings.areas.moveTo });
    expect(within(group).getAllByRole("radio").length).toBeGreaterThan(1);
    await user.click(within(dialog).getByRole("radio", { name: /Windowsill/ }));
    await user.click(go);
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/api/areas/move")?.body).toEqual({
        area_id: AREA2_ID,
        items: [
          { type: "system", id: SYS_ID },
          { type: "vessel", id: VESSEL_ID },
        ],
      }),
    );
    expect(await screen.findByText(strings.areas.moved(2, "Windowsill"))).toBeInTheDocument();
    // Select mode is over.
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("button", { name: strings.roomPage.add })).toBeInTheDocument();
  });

  it("No area sends area_id null", async () => {
    const user = userEvent.setup();
    const calls = selecting({ "POST /api/areas/move": { area: null, count: 1 } });
    open();
    await start(user);
    await user.click(screen.getByRole("checkbox", { name: "DWC tote A" }));
    await user.click(screen.getByRole("button", { name: strings.areas.move }));
    const dialog = await screen.findByRole("dialog", { name: strings.areas.moveTitle(1) });
    await user.click(within(dialog).getByRole("radio", { name: new RegExp(strings.areas.noArea) }));
    await user.click(within(dialog).getByRole("button", { name: strings.areas.move }));
    await waitFor(() => expect(calls.find((c) => c.path === "/api/areas/move")?.body).toMatchObject({ area_id: null }));
    expect(await screen.findByText(strings.areas.moved(1, null))).toBeInTheDocument();
  });

  it("Cancel leaves select mode without a request", async () => {
    const user = userEvent.setup();
    const calls = selecting();
    open();
    await start(user);
    await user.click(screen.getByRole("checkbox", { name: "DWC tote A" }));
    await user.click(screen.getByRole("button", { name: strings.actions.cancel }));
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("Select all on an area ticks its items only", async () => {
    const user = userEvent.setup();
    selecting();
    open();
    await start(user);
    const shelf = await screen.findByRole("region", { name: "Grow shelf" });
    await user.click(within(shelf).getByRole("button", { name: strings.areas.selectAll }));
    expect(screen.getByRole("checkbox", { name: "DWC tote A" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Cube tray" })).not.toBeChecked();
    expect(screen.getByText(strings.areas.selected(1))).toBeInTheDocument();
    // An area with nothing in it has nothing to select.
    const empty = screen.getByRole("region", { name: "Windowsill" });
    expect(within(empty).queryByRole("button", { name: strings.areas.selectAll })).toBeNull();
  });

  it("offline, the bar's Move is disabled", async () => {
    const user = userEvent.setup();
    selecting();
    open();
    await start(user);
    await user.click(screen.getByRole("checkbox", { name: "DWC tote A" }));
    expect(screen.getByRole("button", { name: strings.areas.move })).toBeEnabled();
    act(() => onlineManager.setOnline(false));
    await waitFor(() => expect(screen.getByRole("button", { name: strings.areas.move })).toBeDisabled());
    expect(screen.getByText(strings.offline.needsConnection)).toBeInTheDocument();
  });

  it("New area in the move sheet picks the area it makes", async () => {
    const user = userEvent.setup();
    const made = area({ id: "dddddddd-dddd-4ddd-8ddd-ddddddddddd9", name: "Floor", kind: "floor", sort: 2 });
    const calls = selecting({ "POST /api/areas": made, "POST /api/areas/move": { area: made, count: 1 } });
    open();
    await start(user);
    await user.click(screen.getByRole("checkbox", { name: "DWC tote A" }));
    await user.click(screen.getByRole("button", { name: strings.areas.move }));
    const dialog = await screen.findByRole("dialog", { name: strings.areas.moveTitle(1) });
    await user.click(within(dialog).getByRole("button", { name: new RegExp(strings.areas.newArea) }));
    const add = await screen.findByRole("dialog", { name: strings.areas.addTitle });
    await user.type(within(add).getByLabelText(strings.areas.name), "Floor");
    await user.click(within(add).getByRole("button", { name: strings.areas.add }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/areas")).toBe(true));
    const back = await screen.findByRole("dialog", { name: strings.areas.moveTitle(1) });
    await user.click(within(back).getByRole("button", { name: strings.areas.move }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/api/areas/move")?.body).toMatchObject({ area_id: made.id }),
    );
  });
});

describe("Edit room", () => {
  const withArea = (extra: Record<string, unknown> = {}) =>
    api({ "GET /api/areas": [area()], "GET /api/systems": [system({ area_id: AREA_ID })], ...extra });
  const openEdit = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole("button", { name: strings.roomPage.actions }));
    await user.click(screen.getByRole("button", { name: strings.roomPage.editRoom }));
    return screen.findByRole("dialog", { name: strings.roomPage.editRoom });
  };

  it("renames the room and the heading follows", async () => {
    const user = userEvent.setup();
    // The server answers with the new name from then on (the page refetches the room after saving).
    let current = ROOM;
    const calls = withArea({
      [`GET /api/locations/${ROOM.id}`]: () => current,
      [`PATCH /api/locations/${ROOM.id}`]: (body: { name: string }) => {
        current = { ...ROOM, name: body.name };
        return current;
      },
    });
    open();
    const dialog = await openEdit(user);
    const name = within(dialog).getByLabelText(strings.places.roomName);
    expect(name).toHaveValue(ROOM.name);
    await user.clear(name);
    await user.type(name, "Grow room");
    await user.click(within(dialog).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Grow room" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Grow room" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("an unchanged name closes without a request", async () => {
    const user = userEvent.setup();
    const calls = withArea();
    open();
    const dialog = await openEdit(user);
    await user.click(within(dialog).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });
});
