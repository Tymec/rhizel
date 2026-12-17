import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Vessel } from "../src/pages/Vessel";
import { strings } from "../src/strings";
import {
  AREA_ID,
  AREA2_ID,
  affects,
  area,
  batch,
  photoEvent,
  plant,
  ROOM,
  species,
  VESSEL_ID,
  vessel,
} from "./fixtures";
import { setWide } from "./media";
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
/** On the phone, Edit sits in the Vessel actions menu. */
async function openEditSheet(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: strings.propagation.actions }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: strings.propagation.edit }));
}
const patchBody = (calls: { method: string; body: unknown }[]) => calls.find((c) => c.method === "PATCH")?.body;

describe("Vessel page: the Area field", () => {
  it("picks another area and sends area_id with the usual fields", async () => {
    const user = userEvent.setup();
    const calls = openEdit();
    await openEditSheet(user);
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
    await openEditSheet(user);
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
    await openEditSheet(user);
    await user.selectOptions(await screen.findByLabelText(strings.areas.field), "");
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(patchBody(calls)).toEqual({ name: "Cube tray", location_id: ROOM.id, area_id: null }));
  });

  it("a room without areas shows no Area field", async () => {
    const user = userEvent.setup();
    openEdit(vessel(), {});
    await openEditSheet(user);
    await screen.findByLabelText(strings.propagation.vesselName);
    expect(screen.queryByLabelText(strings.areas.field)).toBeNull();
  });

  it("New area... opens Add area and saving it selects the new area", async () => {
    const user = userEvent.setup();
    const calls = openEdit();
    await openEditSheet(user);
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
      "GET /api/areas": [],
      "GET /api/affects": [],
      [`PATCH /api/vessels/${VESSEL_ID}`]: vessel({ name: "Tray 2", location_id: other.id }),
    });
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    await openEditSheet(user);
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
      "GET /api/areas": [],
      "GET /api/affects": [],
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
      "GET /api/areas": [],
      "GET /api/affects": [],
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

const inTray = plant({
  id: "66666666-6666-4666-8666-666666666666",
  name: "Basil 1",
  placement: {
    type: "vessel",
    vessel_id: VESSEL_ID,
    vessel_name: "Cube tray",
    location_id: ROOM.id,
    since: "2026-11-01T00:00:00Z",
  },
});

function openPage(extra: Record<string, unknown> = {}) {
  const calls = mockApi({
    [`GET /api/vessels/${VESSEL_ID}`]: vessel({ area_id: AREA_ID, area_name: "Grow shelf" }),
    "GET /api/seed-batches": [batch()],
    "GET /api/plants": [inTray],
    "GET /api/species": species,
    "GET /api/locations": [ROOM],
    "GET /api/areas": [area()],
    "GET /api/affects": [affects()],
    "GET /api/costs/scope": {
      month_minor: 0,
      lifetime_minor: 0,
      gave_back_minor: 0,
      passed_on: null,
      parts: [],
      month_parts: [],
      since: null,
      badge: null,
    },
    ...extra,
  });
  renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
  return calls;
}

describe("Vessel page: what's in it", () => {
  afterEach(() => setWide(false));

  it("lists the seed batches and the plants in one card, each under its own label", async () => {
    openPage();
    const card = await screen.findByRole("region", { name: strings.propagation.whatsIn });
    expect(within(card).getByText(strings.propagation.batches)).toBeInTheDocument();
    expect(within(card).getByText(strings.propagation.plants)).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /Basil 1/ })).toHaveAttribute("href", `/plants/${inTray.id}`);
    expect(within(card).getAllByRole("link").length).toBe(2);
    expect(screen.queryByRole("region", { name: strings.propagation.plants })).toBeNull();
  });

  it("shows a sub-label only when its list has rows", async () => {
    openPage({ "GET /api/seed-batches": [] });
    const card = await screen.findByRole("region", { name: strings.propagation.whatsIn });
    expect(within(card).queryByText(strings.propagation.batches)).toBeNull();
    expect(within(card).getByText(strings.propagation.plants)).toBeInTheDocument();
  });

  it("an empty active vessel says so, and its New batch opens the batch sheet", async () => {
    const user = userEvent.setup();
    openPage({ "GET /api/seed-batches": [], "GET /api/plants": [], "GET /api/species": species });
    expect(await screen.findByText(strings.propagation.emptyTitle)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: strings.propagation.whatsIn })).toBeNull();
    await user.click(screen.getByRole("button", { name: strings.propagation.newBatch }));
    expect(await screen.findByRole("dialog", { name: strings.propagation.newBatchTitle })).toBeInTheDocument();
  });

  it("the phone's section header carries a New batch link", async () => {
    const user = userEvent.setup();
    openPage();
    const card = await screen.findByRole("region", { name: strings.propagation.whatsIn });
    await user.click(within(card).getByRole("button", { name: strings.propagation.newBatch }));
    expect(await screen.findByRole("dialog", { name: strings.propagation.newBatchTitle })).toBeInTheDocument();
  });

  it("the sub-line names the area and links to it on the room page", async () => {
    openPage();
    const link = await screen.findByRole("link", { name: "Grow shelf" });
    expect(link).toHaveAttribute("href", `/places/${ROOM.id}#area-${AREA_ID}`);
  });

  it("the phone's actions menu holds Edit, Photo and Archive, and the page no longer has those buttons", async () => {
    const user = userEvent.setup();
    openPage();
    await screen.findByRole("region", { name: strings.propagation.whatsIn });
    expect(screen.queryByRole("button", { name: strings.propagation.edit })).toBeNull();
    expect(screen.queryByRole("button", { name: strings.propagation.archive })).toBeNull();
    await user.click(screen.getByRole("button", { name: strings.propagation.actions }));
    const menu = screen.getByRole("dialog");
    for (const name of [strings.propagation.edit, strings.propagation.addPhoto, strings.propagation.archive])
      expect(within(menu).getByRole("button", { name })).toBeInTheDocument();
  });

  it("Archive in the menu archives the vessel", async () => {
    const user = userEvent.setup();
    const calls = openPage({ [`PATCH /api/vessels/${VESSEL_ID}`]: vessel({ status: "archived" }) });
    await screen.findByRole("region", { name: strings.propagation.whatsIn });
    await user.click(screen.getByRole("button", { name: strings.propagation.actions }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: strings.propagation.archive }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "archived" }));
  });

  it("an archived vessel's menu holds only Edit", async () => {
    const user = userEvent.setup();
    openPage({ [`GET /api/vessels/${VESSEL_ID}`]: vessel({ status: "archived" }) });
    await screen.findByRole("heading", { name: "Cube tray" });
    await user.click(screen.getByRole("button", { name: strings.propagation.actions }));
    const menu = screen.getByRole("dialog");
    expect(within(menu).getByRole("button", { name: strings.propagation.edit })).toBeInTheDocument();
    expect(within(menu).queryByRole("button", { name: strings.propagation.archive })).toBeNull();
  });

  it("on a wide screen What affects it leads the right column, before Money, and the header keeps its buttons", async () => {
    setWide(true);
    const { container } = (() => {
      openPage({
        "GET /api/costs/scope": {
          month_minor: 900,
          lifetime_minor: 900,
          gave_back_minor: 0,
          passed_on: null,
          parts: [],
          month_parts: [],
          since: "2026-11-10",
          badge: null,
        },
      });
      return { container: document.body };
    })();
    const affectsCard = await screen.findByRole("region", { name: strings.gear.affects.title });
    const money = await screen.findByRole("region", { name: strings.costs.money.title });
    expect(affectsCard.compareDocumentPosition(money) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector(".vessel-top")).toBeNull();
    const [left, right] = Array.from(container.querySelectorAll(".system-cols > .stack"));
    expect(within(left as HTMLElement).getByRole("region", { name: strings.propagation.whatsIn })).toBeInTheDocument();
    expect(within(right as HTMLElement).getByRole("region", { name: strings.gear.affects.title })).toBeInTheDocument();
    for (const name of [strings.propagation.addPhoto, strings.propagation.edit, strings.propagation.archive])
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings.propagation.actions })).toBeNull();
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

  it.each([false, true])("the vessel strip has an Add photo link once it has photos (wide: %s)", async (wide) => {
    setWide(wide);
    api([mine(1), mine(2)]);
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    const section = await screen.findByRole("region", { name: "Photos" });
    expect(within(section).getAllByRole("button", { name: /^Shot \d$/ })).toHaveLength(2);
    expect(within(section).queryByRole("button", { name: "Photo" })).toBeNull();
    await userEvent.click(within(section).getByRole("button", { name: strings.photos.addPhoto }));
    expect(await screen.findByRole("dialog", { name: strings.photo.title })).toBeInTheDocument();
    setWide(false);
  });

  it("the vessel strip stays hidden without photos and Add photo is in the menu", async () => {
    api([]);
    renderAt(<Vessel />, { path: "/vessels/:id", url: `/vessels/${VESSEL_ID}` });
    await screen.findByRole("heading", { name: "Cube tray" });
    expect(screen.queryByRole("region", { name: "Photos" })).toBeNull();
    expect(screen.queryByRole("button", { name: strings.photos.addPhoto })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: strings.propagation.actions }));
    expect(
      within(screen.getByRole("dialog")).getByRole("button", { name: strings.propagation.addPhoto }),
    ).toBeInTheDocument();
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
