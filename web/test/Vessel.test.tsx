import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Vessel } from "../src/pages/Vessel";
import { strings } from "../src/strings";
import { ROOM, species, vessel, VESSEL_ID } from "./fixtures";
import { mockApi, renderAt } from "./render";

afterEach(() => vi.unstubAllGlobals());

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
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Tray 2", location_id: other.id }));
  });
});
