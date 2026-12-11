import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { VesselSheet } from "../src/components/VesselSheet";
import { strings } from "../src/strings";
import { AREA2_ID, area, ROOM, vessel } from "./fixtures";
import { mockApi, renderAt } from "./render";

const NEW_AREA = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const shelf = area();
const sill = area({ id: AREA2_ID, name: "Windowsill", kind: "windowsill", sort: 1 });

function open(areas: unknown[] = [shelf, sill]) {
  const calls = mockApi({
    "GET /api/locations": [ROOM],
    "GET /api/areas": areas,
    "POST /api/areas": area({ id: NEW_AREA, name: "Floor spot", kind: "floor" }),
    "POST /api/vessels": vessel(),
  });
  renderAt(<VesselSheet open onClose={() => {}} locationId={ROOM.id} />, { path: "/", url: "/" });
  return calls;
}
const body = (calls: { method: string; path: string; body: unknown }[]) =>
  calls.find((c) => c.method === "POST" && c.path === "/api/vessels")?.body;

describe("Add vessel: the Area field", () => {
  it("picks an area and sends area_id with the vessel", async () => {
    const user = userEvent.setup();
    const calls = open();
    await user.type(await screen.findByLabelText(strings.propagation.vesselName), "Seed tray");
    await user.selectOptions(await screen.findByLabelText(strings.areas.field), AREA2_ID);
    await user.click(screen.getByRole("button", { name: strings.propagation.saveVessel }));
    await waitFor(() =>
      expect(body(calls)).toMatchObject({ name: "Seed tray", location_id: ROOM.id, area_id: AREA2_ID }),
    );
  });

  it("sends no area_id when none is picked", async () => {
    const user = userEvent.setup();
    const calls = open();
    await user.type(await screen.findByLabelText(strings.propagation.vesselName), "Seed tray");
    expect(await screen.findByLabelText(strings.areas.field)).toHaveValue("");
    await user.click(screen.getByRole("button", { name: strings.propagation.saveVessel }));
    await waitFor(() => expect(body(calls)).toBeDefined());
    expect(body(calls)).not.toHaveProperty("area_id");
  });

  it("a room without areas shows no Area field", async () => {
    open([]);
    await screen.findByLabelText(strings.propagation.vesselName);
    await waitFor(() => expect(screen.queryByLabelText(strings.areas.field)).toBeNull());
  });

  it("New area... opens Add area, and saving it selects the new area for the vessel", async () => {
    const user = userEvent.setup();
    const calls = open();
    await user.type(await screen.findByLabelText(strings.propagation.vesselName), "Seed tray");
    await user.selectOptions(await screen.findByLabelText(strings.areas.field), "__new");
    const add = await screen.findByRole("dialog", { name: strings.areas.addTitle });
    await user.type(within(add).getByLabelText(strings.areas.name), "Floor spot");
    await user.click(within(add).getByRole("button", { name: strings.areas.add }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: strings.areas.addTitle })).toBeNull());
    // Saving the area did not save the vessel.
    expect(body(calls)).toBeUndefined();
    await waitFor(() => expect(screen.getByLabelText(strings.areas.field)).toHaveValue(NEW_AREA));
    await user.click(screen.getByRole("button", { name: strings.propagation.saveVessel }));
    await waitFor(() => expect(body(calls)).toMatchObject({ name: "Seed tray", area_id: NEW_AREA }));
  });
});
