import { type Layout, siteLabel } from "@hydrocore/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { System } from "../src/pages/System";
import { strings } from "../src/strings";
import { plant, ROOM, species, SYS_ID, system } from "./fixtures";
import { mockApi, renderAt } from "./render";

afterEach(() => vi.unstubAllGlobals());

const placed = plant();
const loose = plant({ id: "44444444-4444-4444-8444-444444444444", name: "Basil", placement: null });
const S = system();
const emptySpot = `${siteLabel(S.layout as Layout, "R1C2") || strings.lid.spot}, ${strings.lid.empty}`;

function api(extra: Record<string, unknown> = {}) {
  return mockApi({
    [`GET /api/systems/${SYS_ID}`]: S,
    [`GET /api/locations/${ROOM.id}`]: ROOM,
    "GET /api/species": species,
    // The system's own plants, or every alive plant (to find the unplaced ones).
    "GET /api/plants": (_b: unknown, url: URL) => (url.searchParams.get("system_id") ? [placed] : [placed, loose]),
    ...extra,
  });
}
const open = () => renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });

describe("System page", () => {
  it("tapping an empty spot offers the plants that aren't anywhere, and places the chosen one there", async () => {
    const user = userEvent.setup();
    const calls = api({ [`POST /api/plants/${loose.id}/move`]: { plant: { ...loose, placement: placed.placement }, emptied_vessel: null } });
    open();
    await user.click(await screen.findByRole("button", { name: emptySpot }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).queryByRole("button", { name: /Habanero 1/ })).toBeNull();
    await user.click(await within(sheet).findByRole("button", { name: /Basil/ }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")).toMatchObject({ path: `/api/plants/${loose.id}/move`, body: { target: { type: "site", id: "s1" } } }));
  });

  it("offers a new plant for that spot", async () => {
    const user = userEvent.setup();
    api();
    open();
    await user.click(await screen.findByRole("button", { name: emptySpot }));
    expect(within(screen.getByRole("dialog")).getByRole("link", { name: strings.system.newPlantHere })).toHaveAttribute("href", "/plants/new?site=s1");
  });

  it("says so when every plant already has a place", async () => {
    const user = userEvent.setup();
    api({ "GET /api/plants": [placed] });
    open();
    await user.click(await screen.findByRole("button", { name: emptySpot }));
    expect(within(screen.getByRole("dialog")).getByText(strings.system.noLoosePlants)).toBeInTheDocument();
  });
});

describe("Editing a system", () => {
  it("can move it to another room, leaving its rack", async () => {
    const user = userEvent.setup();
    const other = { ...ROOM, id: "66666666-6666-4666-8666-666666666666", name: "Attic" };
    const calls = api({ "GET /api/locations": [ROOM, other], [`PATCH /api/systems/${SYS_ID}`]: S });
    open();
    await user.click(await screen.findByRole("button", { name: strings.system.menu }));
    await user.click(screen.getByRole("button", { name: strings.system.edit }));
    await user.selectOptions(await screen.findByLabelText(strings.system.room), other.id);
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ location_id: other.id, rack_id: null }));
  });
});
