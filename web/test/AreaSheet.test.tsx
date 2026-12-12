import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AreaSheet } from "../src/components/areas/AreaSheet";
import { AREA_ID, area, equipment, ROOM } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

const lit = equipment({ serves: [{ type: "area", id: AREA_ID, name: "Grow shelf" }] });

function mount(props: Partial<React.ComponentProps<typeof AreaSheet>> = {}) {
  return renderAt(<AreaSheet open onClose={() => {}} locationId={ROOM.id} roomName={ROOM.name} {...props} />, {
    path: "/",
    url: "/",
  });
}

describe("AreaSheet", () => {
  it("adds an area: Shelf is preselected and the pick goes out", async () => {
    const calls = mockApi({ "POST /api/areas": area({ name: "Top shelf", kind: "windowsill" }) });
    const onSaved = vi.fn();
    mount({ onSaved });
    expect(screen.getByRole("dialog", { name: "Add area" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Shelf" })).toBeChecked();
    await userEvent.type(screen.getByLabelText("Name"), "Top shelf");
    await userEvent.click(screen.getByRole("radio", { name: "Windowsill" }));
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      location_id: ROOM.id,
      name: "Top shelf",
      kind: "windowsill",
    });
    expect(onSaved.mock.calls[0]?.[0]).toMatchObject({ name: "Top shelf" });
  });

  it("a taken name shows the message and keeps the typing", async () => {
    mockApi({ "POST /api/areas": httpError(409, "There's already an area called “Top shelf” in this room") });
    mount();
    await userEvent.type(screen.getByLabelText("Name"), "Top shelf");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText(/already an area called/)).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Top shelf");
  });

  it("edit sends only what changed", async () => {
    const calls = mockApi({ [`PATCH /api/areas/${AREA_ID}`]: area({ name: "Low shelf" }), "GET /api/equipment": [] });
    mount({ area: area() });
    expect(screen.getByRole("dialog", { name: "Edit area" })).toBeInTheDocument();
    const name = screen.getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Low shelf");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Low shelf" });
  });

  it("delete asks in place, names what stays, and cancel sends nothing", async () => {
    const calls = mockApi({ "GET /api/equipment": [], [`DELETE /api/areas/${AREA_ID}`]: undefined });
    mount({ area: area({ systems: 1, vessels: 1 }) });
    await userEvent.click(screen.getByRole("button", { name: "Delete area" }));
    expect(screen.getByText("Delete Grow shelf?")).toBeInTheDocument();
    expect(screen.getByText("Its 2 things stay in Spare room.")).toBeInTheDocument();
    const ask = screen.getByText("Delete Grow shelf?").closest(".card") as HTMLElement;
    await userEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Delete area" })).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("delete says how many readings go with the area", async () => {
    mockApi({ "GET /api/equipment": [] });
    mount({ area: area({ systems: 0, vessels: 0, reading_count: 3 }) });
    await userEvent.click(screen.getByRole("button", { name: "Delete area" }));
    expect(screen.getByText(/Its 3 readings go too\./)).toBeInTheDocument();
  });

  it("delete mentions lights only when a device is set on the area, and sends the delete", async () => {
    const calls = mockApi({ "GET /api/equipment": [lit], [`DELETE /api/areas/${AREA_ID}`]: undefined });
    const onClose = vi.fn();
    mount({ area: area({ systems: 1, vessels: 1 }), onClose });
    await userEvent.click(screen.getByRole("button", { name: "Delete area" }));
    expect(await screen.findByText(/Lights set on it keep lighting them/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "DELETE" && c.path === `/api/areas/${AREA_ID}`)).toBe(true),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
