import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AreaSheet } from "../src/components/areas/AreaSheet";
import { EquipmentSheet } from "../src/components/gear/EquipmentSheet";
import { DetailsForm } from "../src/pages/plant/forms";
import { EditRoomSheet } from "../src/pages/room/EditRoomSheet";
import { EditForm as EditSystem } from "../src/pages/System";
import { EditVessel } from "../src/pages/Vessel";
import { strings } from "../src/strings";
import { AREA_ID, area, equipment, plant, ROOM, SYS_ID, species, system, VESSEL_ID, vessel } from "./fixtures";
import { mockApi, renderAt } from "./render";

const addName = async (name: string) => {
  await userEvent.click(screen.getByText(strings.aliases.otherNames));
  await userEvent.type(screen.getByRole("textbox", { name: strings.aliases.add }), `${name}{Enter}`);
};

describe("a form sends aliases only when they changed", () => {
  it("area", async () => {
    const calls = mockApi({
      [`PATCH /api/areas/${AREA_ID}`]: area(),
      "GET /api/equipment": [equipment()],
    });
    renderAt(<AreaSheet open onClose={() => {}} locationId={ROOM.id} roomName={ROOM.name} area={area()} />, {
      path: "/",
      url: "/",
    });
    // Closing with nothing changed sends no request.
    await userEvent.type(screen.getByLabelText("Name"), "{Enter}");
    await addName("Top shelf");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ aliases: ["Top shelf"] });
  });

  it("room: aliases alone, then nothing when unchanged", async () => {
    const calls = mockApi({ [`PATCH /api/locations/${ROOM.id}`]: ROOM });
    const { unmount } = renderAt(
      <EditRoomSheet open onClose={() => {}} locationId={ROOM.id} name={ROOM.name} aliases={["Cellar"]} />,
      { path: "/", url: "/" },
    );
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(screen.getByRole("button", { name: strings.actions.save })).toBeEnabled());
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    await addName("Spare");
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ aliases: ["Cellar", "Spare"] });
    unmount();
  });
});

const patchBody = async (calls: { method: string; path: string; body: unknown }[], path?: string) => {
  const mine = (c: { method: string; path: string }) => c.method === "PATCH" && (!path || c.path === path);
  await waitFor(() => expect(calls.some(mine)).toBe(true));
  return calls.find(mine)?.body;
};

describe("a form sends aliases only when they changed (systems, vessels, plants, equipment)", () => {
  it("system: the other names ride with the rest, and are left out when unchanged", async () => {
    const calls = mockApi({
      [`PATCH /api/systems/${SYS_ID}`]: system(),
      "GET /api/locations": [ROOM],
      "GET /api/settings": { timezone: "UTC" },
    });
    renderAt(<EditSystem s={system({ aliases: ["Big tote"] }) as never} onDone={() => {}} />, { path: "/", url: "/" });
    await userEvent.click(await screen.findByRole("button", { name: strings.actions.save }));
    expect(await patchBody(calls)).not.toHaveProperty("aliases");
    calls.length = 0;
    await addName("Tote two");
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    expect(await patchBody(calls)).toMatchObject({ aliases: ["Big tote", "Tote two"] });
  });

  it("vessel", async () => {
    const calls = mockApi({ [`PATCH /api/vessels/${VESSEL_ID}`]: vessel(), "GET /api/locations": [ROOM] });
    renderAt(<EditVessel v={vessel() as never} onDone={() => {}} />, { path: "/", url: "/" });
    await userEvent.click(await screen.findByRole("button", { name: strings.actions.save }));
    expect(await patchBody(calls)).not.toHaveProperty("aliases");
    calls.length = 0;
    await addName("Seed tray");
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    expect(await patchBody(calls)).toMatchObject({ aliases: ["Seed tray"] });
  });

  it("plant details", async () => {
    const p = plant();
    const calls = mockApi({
      [`PATCH /api/plants/${p.id}`]: p,
      "GET /api/species": species,
      "GET /api/plants": [],
      "GET /api/settings": { timezone: "UTC" },
    });
    renderAt(<DetailsForm p={p as never} onDone={() => {}} />, { path: "/", url: "/" });
    await addName("Mother plant");
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    expect(await patchBody(calls)).toEqual({ aliases: ["Mother plant"] });
  });

  it("equipment: inside the More fold, edit only", async () => {
    const e = equipment({ aliases: ["Grow lamp"] });
    const calls = mockApi({
      [`PATCH /api/equipment/${e.id}`]: e,
      "GET /api/locations": [ROOM],
      "GET /api/racks": [],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/areas": [],
      "GET /api/settings": { timezone: "UTC" },
    });
    renderAt(
      <EquipmentSheet open onClose={() => {}} locationId={ROOM.id} roomName={ROOM.name} equipment={e as never} />,
      { path: "/", url: "/" },
    );
    await addName("Panel");
    await userEvent.click(screen.getByRole("button", { name: strings.gear.equipment.save }));
    expect(await patchBody(calls, `/api/equipment/${e.id}`)).toEqual({ aliases: ["Grow lamp", "Panel"] });
  });
});
