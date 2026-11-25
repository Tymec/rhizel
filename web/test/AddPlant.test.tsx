import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddPlant } from "../src/pages/AddPlant";
import { Plants } from "../src/pages/Plants";
import { strings } from "../src/strings";
import { plant, ROOM, species, system, vessel } from "./fixtures";
import { mockApi, renderAt } from "./render";

afterEach(() => vi.unstubAllGlobals());

const base = {
  "GET /api/species": species,
  "GET /api/locations": [ROOM],
  "GET /api/systems": [system()],
  "GET /api/vessels": [vessel()],
  "GET /api/plants": [plant()],
};

async function openAdd(extra: Record<string, unknown> = {}) {
  const calls = mockApi({ ...base, ...extra });
  renderAt(<AddPlant />, { path: "/plants/new", url: "/plants/new" });
  await screen.findByRole("option", { name: /Monstera/ });
  return calls;
}

describe("AddPlant", () => {
  it("presets the stage from origin and species", async () => {
    const user = userEvent.setup();
    await openAdd();
    await user.selectOptions(screen.getByLabelText(strings.plants.species), "monstera-deliciosa");
    await user.click(screen.getByRole("button", { name: strings.plants.origins.cutting }));
    expect(screen.getByLabelText(strings.plants.stage)).toHaveValue("rooting");
    await user.selectOptions(screen.getByLabelText(strings.plants.species), "capsicum-chinense");
    await user.click(screen.getByRole("button", { name: strings.plants.origins.seed }));
    expect(screen.getByLabelText(strings.plants.stage)).toHaveValue("germinating");
  });

  it("offers only the species' stages", async () => {
    const user = userEvent.setup();
    await openAdd();
    await user.selectOptions(screen.getByLabelText(strings.plants.species), "monstera-deliciosa");
    const options = within(screen.getByLabelText(strings.plants.stage))
      .getAllByRole("option")
      .map((o) => o.getAttribute("value"));
    expect(options).toEqual(["rooting", "vegetative"]);
  });

  it("lists sites in plain words", async () => {
    const user = userEvent.setup();
    await openAdd();
    await user.click(await screen.findByRole("radio", { name: /Spare room/ }));
    await user.click(screen.getByRole("radio", { name: /DWC tote A/ }));
    // A taken grid spot names its plant and can't be picked; free ones can.
    expect(await screen.findByRole("radio", { name: "Row 1 · spot 1, taken by Habanero 1" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Row 1 · spot 2, free" })).toBeEnabled();
    expect(screen.getByRole("radio", { name: /Cube tray/ })).toBeInTheDocument();
    expect(screen.queryByText(/R1C1/)).toBeNull();
  });

  it("starts at the spot it was opened from", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ ...base, "POST /api/plants": plant() });
    renderAt(<AddPlant />, { path: "/plants/new", url: "/plants/new?site=s1" });
    await screen.findByRole("option", { name: /Monstera/ });
    expect(await screen.findByRole("radio", { name: "Row 1 · spot 2, free" })).toBeChecked();
    await user.type(screen.getByLabelText(strings.plants.name), "Basil");
    await user.click(screen.getByRole("button", { name: strings.actions.add }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ target: { type: "site", id: "s1" } }),
    );
  });

  it("tapping a room picks nothing until a card is chosen", async () => {
    const user = userEvent.setup();
    const calls = await openAdd({ "POST /api/plants": plant() });
    await user.click(await screen.findByRole("radio", { name: /Spare room/ }));
    const cards = screen.getByRole("radiogroup", { name: strings.picker.system });
    expect(within(cards).queryByRole("radio", { checked: true })).toBeNull();
    await user.type(screen.getByLabelText(strings.plants.name), "Basil");
    await user.click(screen.getByRole("button", { name: strings.actions.add }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ target: null }));
  });

  it("uses the Settings timezone's day once settings load", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-22T11:00:00Z"));
    try {
      const calls = await openAdd({
        "GET /api/settings": { timezone: "Pacific/Kiritimati" },
        "POST /api/plants": plant(),
      });
      await user.type(screen.getByLabelText(strings.plants.name), "Basil");
      await user.click(screen.getByRole("button", { name: strings.actions.add }));
      await waitFor(() =>
        expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ acquired_at: "2026-11-23" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps input when the save fails", async () => {
    const user = userEvent.setup();
    await openAdd();
    await user.type(screen.getByLabelText(strings.plants.name), "Pepper 7");
    await user.click(screen.getByRole("button", { name: strings.actions.add }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText(strings.plants.name)).toHaveValue("Pepper 7");
  });
});

describe("Plants care marks", () => {
  it("plant rows get a dot and an issue badge", async () => {
    const p = plant({ open_issues: 1 });
    mockApi({
      ...base,
      "GET /api/plants": [p],
      "GET /api/care/summary": {
        [`plant:${p.id}`]: {
          worst: { kind: "top_up", state: "overdue", due: "2026-11-01" },
          due_count: 1,
          reading: null,
        },
      },
    });
    renderAt(<Plants />, { path: "/plants", url: "/plants" });
    const row = await screen.findByRole("link", { name: /Habanero 1/ });
    await waitFor(() => expect(row.querySelector(".plant-icon-dot")).not.toBeNull());
    expect(within(row).getByText(strings.plants.issues(1))).toBeInTheDocument();
  });
});

describe("Plants", () => {
  const basil = plant({
    id: "66666666-6666-4666-8666-666666666666",
    name: "Basil",
    species: { id: "monstera-deliciosa", common: "Monstera", latin: null },
    placement: null,
  });
  const dead = plant({
    id: "77777777-7777-4777-8777-777777777777",
    name: "Old chili",
    status: "dead",
    placement: null,
  });

  it("groups plants by place and searches", async () => {
    const user = userEvent.setup();
    mockApi({ ...base, "GET /api/plants": [plant(), basil, dead] });
    renderAt(<Plants />, { path: "/plants", url: "/plants" });
    expect(await screen.findByText("DWC tote A")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Habanero 1/ })).toHaveTextContent("Row 1 · spot 1");
    await user.type(screen.getByRole("searchbox"), "basil");
    expect(screen.queryByRole("link", { name: /Habanero 1/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Basil/ })).toBeInTheDocument();
  });

  it("ended plants are behind a toggle", async () => {
    const user = userEvent.setup();
    mockApi({ ...base, "GET /api/plants": [plant(), dead] });
    renderAt(<Plants />, { path: "/plants", url: "/plants" });
    await screen.findByRole("link", { name: /Habanero 1/ });
    expect(screen.queryByRole("link", { name: /Old chili/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: strings.plants.showEnded(1) }));
    expect(screen.getByRole("link", { name: /Old chili/ })).toBeInTheDocument();
  });
});
