import type { PlacementTarget } from "@hydrocore/shared";
import { focusManager } from "@tanstack/react-query";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpotPicker } from "../src/components/SpotPicker";
import { strings } from "../src/strings";
import { plant, ROOM, SYS_ID, species, system, vessel } from "./fixtures";
import { mockApi, renderAt } from "./render";

afterEach(() => vi.unstubAllGlobals());

const reaper = plant({
  id: "r",
  name: "Reaper",
  placement: {
    type: "site",
    site_id: "s1",
    site_key: "R1C2",
    system_id: SYS_ID,
    system_name: "DWC tote A",
    location_id: ROOM.id,
    since: "",
  },
});

function Harness({ onChange }: { onChange: (t: PlacementTarget | null) => void }) {
  const [v, setV] = useState<PlacementTarget | null>({ type: "site", id: "s0" });
  return (
    <SpotPicker
      value={v}
      current={{ type: "site", id: "s0" }}
      onChange={(t) => {
        setV(t);
        onChange(t);
      }}
    />
  );
}

function setup() {
  const onChange = vi.fn();
  mockApi({
    "GET /api/locations": [ROOM],
    "GET /api/systems": [system()],
    "GET /api/vessels": [vessel()],
    "GET /api/plants": [plant(), reaper],
    "GET /api/species": species,
  });
  renderAt(<Harness onChange={onChange} />, { path: "/", url: "/" });
  return onChange;
}

describe("SpotPicker", () => {
  it("taken spots name their plant and can't be picked", async () => {
    setup();
    expect(await screen.findByRole("radio", { name: "Row 1 · spot 2, taken by Reaper" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Row 1 · spot 1, where it is now" })).toBeChecked();
    expect(screen.getByText(strings.picker.free(4))).toBeInTheDocument();
  });

  it("picking a free spot sends its site", async () => {
    const onChange = setup();
    await userEvent.click(await screen.findByRole("radio", { name: "Row 2 · spot 3, free" }));
    expect(onChange).toHaveBeenLastCalledWith({ type: "site", id: "s5" });
    expect(screen.getByRole("radio", { name: "Row 2 · spot 3, free" })).toBeChecked();
  });

  it("not placed sends null", async () => {
    const onChange = setup();
    await userEvent.click(await screen.findByRole("radio", { name: strings.plants.notPlaced }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("a vessel is picked by its card", async () => {
    const onChange = setup();
    await userEvent.click(await screen.findByRole("radio", { name: /Cube tray/ }));
    expect(onChange).toHaveBeenLastCalledWith({ type: "vessel", id: "55555555-5555-4555-8555-555555555555" });
  });
});

describe("SpotPicker keyboard", () => {
  it("arrow keys move between rooms and only the chosen one is a tab stop", async () => {
    mockApi({
      "GET /api/locations": [ROOM, { ...ROOM, id: "r2", name: "Kitchen" }],
      "GET /api/systems": [system()],
      "GET /api/vessels": [vessel()],
      "GET /api/plants": [plant(), reaper],
      "GET /api/species": species,
    });
    renderAt(<Harness onChange={() => {}} />, { path: "/", url: "/" });
    const spare = await screen.findByRole("radio", { name: /Spare room/ });
    expect(spare).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("radio", { name: /Kitchen/ })).toHaveAttribute("tabindex", "-1");
    spare.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: /Kitchen/ })).toHaveFocus();
  });

  it("arrow keys skip taken spots", async () => {
    setup();
    const here = await screen.findByRole("radio", { name: "Row 1 · spot 1, where it is now" });
    here.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "Row 1 · spot 3, free" })).toHaveFocus();
  });
});

describe("SpotPicker data changes", () => {
  it("a picked room that disappears falls back to the plant's room", async () => {
    let rooms = [ROOM, { ...ROOM, id: "r2", name: "Kitchen" }];
    mockApi({
      "GET /api/locations": () => rooms,
      "GET /api/systems": [system()],
      "GET /api/vessels": [vessel()],
      "GET /api/plants": [plant(), reaper],
      "GET /api/species": species,
    });
    renderAt(<Harness onChange={() => {}} />, { path: "/", url: "/" });
    await userEvent.click(await screen.findByRole("radio", { name: /Kitchen/ }));
    rooms = [ROOM];
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await vi.waitFor(() => expect(screen.queryByRole("radio", { name: /Kitchen/ })).toBeNull());
    expect(screen.getByRole("radio", { name: /Spare room/ })).toBeChecked();
    focusManager.setFocused(undefined);
  });
});
