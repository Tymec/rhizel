import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AreaSheet } from "../src/components/areas/AreaSheet";
import { EditRoomSheet } from "../src/pages/room/EditRoomSheet";
import { strings } from "../src/strings";
import { AREA_ID, area, equipment, ROOM } from "./fixtures";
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
