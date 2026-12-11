import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Room } from "../src/pages/Room";
import { strings } from "../src/strings";
import { ROOM, system, VESSEL_ID, vessel } from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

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
