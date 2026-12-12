import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AddPlant, AddPlantSheet } from "../src/pages/AddPlant";
import { Plants } from "../src/pages/Plants";
import { strings } from "../src/strings";
import { plant, ROOM, settingsFixture, species, system, vessel } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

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
  await screen.findByRole("textbox", { name: new RegExp(strings.shortAdd.what) });
  return calls;
}

/** Type into "What is it?" and pick the chip. */
async function pickSpecies(user: ReturnType<typeof userEvent.setup>, text: string, chip: string | RegExp) {
  await user.type(screen.getByRole("textbox", { name: new RegExp(strings.shortAdd.what) }), text);
  await user.click(screen.getByRole("radio", { name: chip }));
}

describe("AddPlant", () => {
  it("presets the stage from origin and species", async () => {
    const user = userEvent.setup();
    await openAdd();
    await pickSpecies(user, "mon", "Monstera");
    await user.click(screen.getByRole("button", { name: strings.plants.origins.cutting }));
    expect(screen.getByLabelText(strings.plants.stage)).toHaveValue("rooting");
    await user.click(screen.getByRole("button", { name: strings.shortAdd.change }));
    await pickSpecies(user, "hab", "Habanero");
    await user.click(screen.getByRole("button", { name: strings.plants.origins.seed }));
    expect(screen.getByLabelText(strings.plants.stage)).toHaveValue("germinating");
  });

  it("offers only the species' stages", async () => {
    const user = userEvent.setup();
    await openAdd();
    await pickSpecies(user, "mon", "Monstera");
    const options = within(screen.getByLabelText(strings.plants.stage))
      .getAllByRole("option")
      .map((o) => o.getAttribute("value"));
    expect(options).toEqual(["rooting", "vegetative"]);
  });

  it("lists sites in plain words", async () => {
    const user = userEvent.setup();
    await openAdd();
    await user.click(screen.getByRole("radio", { name: new RegExp(strings.shortAdd.setUp) }));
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
    await screen.findByRole("textbox", { name: new RegExp(strings.shortAdd.what) });
    expect(await screen.findByRole("radio", { name: "Row 1 · spot 2, free" })).toBeChecked();
    await pickSpecies(user, "mon", "Monstera");
    await user.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ target: { type: "site", id: "s1" } }),
    );
  });

  it("tapping a room picks nothing until a card is chosen", async () => {
    const user = userEvent.setup();
    const calls = await openAdd({ "POST /api/plants": plant() });
    await user.click(screen.getByRole("radio", { name: new RegExp(strings.shortAdd.setUp) }));
    await user.click(await screen.findByRole("radio", { name: /Spare room/ }));
    const cards = screen.getByRole("radiogroup", { name: strings.picker.system });
    expect(within(cards).queryByRole("radio", { checked: true })).toBeNull();
    await pickSpecies(user, "mon", "Monstera");
    await user.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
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
      await pickSpecies(user, "mon", "Monstera");
      await user.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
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
    await pickSpecies(user, "mon", "Monstera");
    await user.clear(screen.getByLabelText(strings.shortAdd.name));
    await user.type(screen.getByLabelText(strings.shortAdd.name), "Pepper 7");
    await user.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText(strings.shortAdd.name)).toHaveValue("Pepper 7");
  });
});

describe("AddPlant: what is it and its name", () => {
  const withBasil = [
    ...species,
    { ...species[1], id: "basil", names: { common: "Basil", latin: "Ocimum basilicum" } },
    { ...species[1], id: "thai-basil", names: { common: "Thai basil", latin: null } },
  ];

  it("offers matching names and fills the name from the pick", async () => {
    const user = userEvent.setup();
    await openAdd({ "GET /api/species": withBasil });
    await user.type(screen.getByRole("textbox", { name: new RegExp(strings.shortAdd.what) }), "bas");
    expect(screen.getByRole("radio", { name: "Basil" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Thai basil" })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Monstera" })).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Basil" }));
    expect(screen.getByLabelText(strings.shortAdd.name)).toHaveValue("Basil");
  });

  it("keeps an edited name when another species is picked", async () => {
    const user = userEvent.setup();
    await openAdd({ "GET /api/species": withBasil });
    await pickSpecies(user, "bas", "Basil");
    await user.clear(screen.getByLabelText(strings.shortAdd.name));
    await user.type(screen.getByLabelText(strings.shortAdd.name), "Kitchen basil");
    await user.click(screen.getByRole("button", { name: strings.shortAdd.change }));
    await pickSpecies(user, "mon", "Monstera");
    expect(screen.getByLabelText(strings.shortAdd.name)).toHaveValue("Kitchen basil");
  });

  it("Enter picks the first suggestion", async () => {
    const user = userEvent.setup();
    await openAdd({ "GET /api/species": withBasil });
    await user.type(screen.getByRole("textbox", { name: new RegExp(strings.shortAdd.what) }), "bas{Enter}");
    expect(screen.getByLabelText(strings.shortAdd.name)).toHaveValue("Basil");
    expect(screen.getByRole("button", { name: strings.shortAdd.change })).toBeInTheDocument();
  });

  it("text that is typed but not picked says what to do, and Not in the list takes it along", async () => {
    const user = userEvent.setup();
    await openAdd({ "GET /api/species": withBasil });
    const what = screen.getByRole("textbox", { name: new RegExp(strings.shortAdd.what) });
    await user.type(what, "bas");
    expect(what).toHaveAccessibleDescription(strings.shortAdd.pickOne);
    await user.clear(what);
    await user.type(what, "Snake plant");
    expect(what).toHaveAccessibleDescription(strings.shortAdd.noMatch("Snake plant"));
    await user.click(screen.getByRole("button", { name: strings.shortAdd.notInList }));
    expect(screen.getByLabelText(strings.kinds.name)).toHaveValue("Snake plant");
    expect(screen.getByRole("button", { name: strings.kinds.growsIn.soil })).toHaveAttribute("aria-pressed", "true");
  });

  it("before anything is typed, the kinds already grown come first", async () => {
    await openAdd({ "GET /api/species": withBasil, "GET /api/plants": [plant({ species: { id: "basil" } })] });
    await waitFor(() => expect(screen.getAllByRole("radio")[0]).toHaveTextContent("Basil"));
  });

  it("the name's note shows once a kind filled it in", async () => {
    const user = userEvent.setup();
    await openAdd();
    expect(screen.queryByText(strings.shortAdd.nameHint)).toBeNull();
    await pickSpecies(user, "mon", "Monstera");
    expect(screen.getByText(strings.shortAdd.nameHint)).toBeInTheDocument();
  });

  it("in the dialog, Not in the list is a second step: add the kind and the plant form has it picked", async () => {
    const user = userEvent.setup();
    const kinds: unknown[] = [...species];
    mockApi({
      ...base,
      "GET /api/species": () => kinds,
      "POST /api/species": (b: unknown) => {
        const made = { ...(b as object), source: "custom", edited: false };
        kinds.push(made);
        return made;
      },
    });
    renderAt(<AddPlantSheet open onClose={() => {}} />, { path: "/plants", url: "/plants" });
    await user.type(await screen.findByRole("textbox", { name: new RegExp(strings.shortAdd.what) }), "Kentia");
    await user.click(screen.getByRole("radio", { name: new RegExp(strings.shortAdd.water) }));
    await user.click(screen.getByRole("button", { name: strings.shortAdd.notInList }));
    // Step 2: the kind form, opened with the typed name and where the plant lives.
    const dialog = screen.getByRole("dialog", { name: strings.kinds.title });
    expect(within(dialog).getByLabelText(strings.kinds.name)).toHaveValue("Kentia");
    expect(within(dialog).getByRole("button", { name: strings.kinds.growsIn.hydro })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByRole("textbox", { name: strings.shortAdd.name })).toBeNull(); // the plant step waits, hidden
    // Back goes to step 1 with nothing lost.
    await user.click(within(dialog).getByRole("button", { name: strings.plants.add }));
    expect(screen.getByRole("dialog", { name: strings.plants.add })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: new RegExp(strings.shortAdd.what) })).toHaveValue("Kentia");
    await user.click(screen.getByRole("button", { name: strings.shortAdd.notInList }));
    await user.click(screen.getByRole("button", { name: strings.kinds.submit }));
    // Step 1 again: the new kind is picked, the name follows it and the earlier choice is kept.
    expect(await screen.findByRole("button", { name: strings.shortAdd.change })).toBeInTheDocument();
    expect(screen.getByLabelText(strings.shortAdd.name)).toHaveValue("Kentia");
    expect(screen.getByRole("radio", { name: new RegExp(strings.shortAdd.water) })).toBeChecked();
    expect(screen.queryByRole("dialog", { name: strings.kinds.title })).toBeNull();
  });

  it("on the page, Not in the list opens the kind step in place and the plant form gets the new kind", async () => {
    const user = userEvent.setup();
    const kinds: unknown[] = [...species];
    await openAdd({
      "GET /api/species": () => kinds,
      "POST /api/species": (b: unknown) => {
        const made = { ...(b as object), source: "custom", edited: false };
        kinds.push(made);
        return made;
      },
    });
    await user.type(screen.getByRole("textbox", { name: new RegExp(strings.shortAdd.what) }), "Kentia");
    await user.click(screen.getByRole("radio", { name: new RegExp(strings.shortAdd.water) }));
    await user.click(screen.getByRole("button", { name: strings.shortAdd.notInList }));
    expect(screen.getByRole("heading", { level: 1, name: strings.kinds.title })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: strings.kinds.growsIn.hydro })).toHaveAttribute("aria-pressed", "true");
    // Back keeps the plant draft.
    await user.click(screen.getByRole("button", { name: strings.actions.back }));
    expect(screen.getByRole("textbox", { name: new RegExp(strings.shortAdd.what) })).toHaveValue("Kentia");
    await user.click(screen.getByRole("button", { name: strings.shortAdd.notInList }));
    await user.click(screen.getByRole("button", { name: strings.kinds.submit }));
    expect(await screen.findByRole("button", { name: strings.shortAdd.change })).toBeInTheDocument();
    expect(screen.getByLabelText(strings.shortAdd.name)).toHaveValue("Kentia");
    expect(screen.getByRole("radio", { name: new RegExp(strings.shortAdd.water) })).toBeChecked();
    expect(screen.getByRole("heading", { level: 1, name: strings.plants.add })).toBeInTheDocument();
  });

  it("a wish picks its species and name", async () => {
    const wish = {
      id: "99999999-9999-4999-8999-999999999999",
      form: "plant",
      species_id: "monstera-deliciosa",
      species_text: null,
      cultivar: null,
      notes: null,
      got_at: null,
    };
    mockApi({ ...base, [`GET /api/wishes/${wish.id}`]: wish });
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${wish.id}` });
    expect(await screen.findByRole("button", { name: strings.shortAdd.change })).toBeInTheDocument();
    expect(screen.getByLabelText(strings.shortAdd.name)).toHaveValue("Monstera");
  });
});

describe("AddPlant: where it lives", () => {
  const post = (calls: { method: string; body: unknown }[]) => calls.find((c) => c.method === "POST")?.body;
  const room2 = { ...ROOM, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Kitchen" };

  it("an empty install names a first room Home and makes a soil pot", async () => {
    const user = userEvent.setup();
    const calls = await openAdd({ "GET /api/locations": [], "POST /api/plants": plant() });
    expect(screen.getByLabelText(strings.shortAdd.room)).toHaveValue("Home");
    await pickSpecies(user, "mon", "Monstera");
    await user.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    await waitFor(() => expect(post(calls)).toMatchObject({ new_home: { kind: "soil_pot", room_name: "Home" } }));
    expect(post(calls)).not.toHaveProperty("target");
  });

  it("an install without a room isn't offered Somewhere I already set up", async () => {
    await openAdd({ "GET /api/locations": [] });
    expect(screen.getByRole("radio", { name: new RegExp(strings.shortAdd.soil) })).toBeChecked();
    expect(screen.queryByRole("radio", { name: new RegExp(strings.shortAdd.setUp) })).toBeNull();
  });

  it("a room chip sends its id", async () => {
    const user = userEvent.setup();
    const calls = await openAdd({ "GET /api/locations": [ROOM, room2], "POST /api/plants": plant() });
    await pickSpecies(user, "mon", "Monstera");
    await user.click(screen.getByRole("radio", { name: "Kitchen" }));
    await user.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    await waitFor(() => expect(post(calls)).toMatchObject({ new_home: { kind: "soil_pot", location_id: room2.id } }));
  });

  it("+ New room sends a room name; water sends water_culture", async () => {
    const user = userEvent.setup();
    const calls = await openAdd({ "POST /api/plants": plant() });
    await pickSpecies(user, "mon", "Monstera");
    await user.click(screen.getByRole("radio", { name: new RegExp(strings.shortAdd.water) }));
    await user.click(screen.getByRole("radio", { name: /New room/ }));
    await user.type(screen.getByLabelText(strings.shortAdd.newRoom), "Porch");
    await user.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    await waitFor(() => expect(post(calls)).toMatchObject({ new_home: { kind: "water_culture", room_name: "Porch" } }));
  });

  it("the reminder line follows the species' water interval", async () => {
    const user = userEvent.setup();
    const four = [
      {
        ...species[1],
        id: "basil",
        names: { common: "Basil", latin: null },
        profiles: { default: { water_every_days: [4, 6] } },
      },
    ];
    await openAdd({ "GET /api/species": four });
    await pickSpecies(user, "bas", "Basil");
    expect(screen.getByText(strings.shortAdd.reminders("water", 4))).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: new RegExp(strings.shortAdd.water) }));
    expect(screen.getByText(strings.shortAdd.reminders("water_change", 7))).toBeInTheDocument();
  });

  it("an error keeps the form filled", async () => {
    const user = userEvent.setup();
    await openAdd({ "POST /api/plants": httpError(400, "No such room", "bad_request") });
    await pickSpecies(user, "mon", "Monstera");
    await user.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText(strings.shortAdd.name)).toHaveValue("Monstera");
  });
});

describe("AddPlant: more details", () => {
  const post = (calls: { method: string; body: unknown }[]) => calls.find((c) => c.method === "POST")?.body;
  const openDetails = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByText(strings.shortAdd.moreDetails));

  it("is closed by default", async () => {
    await openAdd();
    expect(screen.getByText(strings.shortAdd.moreDetails).closest("details")).not.toHaveAttribute("open");
  });

  it("uses the plainer words", () => {
    expect(strings.plants.cultivar).toBe("Variety");
    expect(strings.plants.origins.division).toBe("Split");
  });

  it("every field reaches the POST body", async () => {
    const user = userEvent.setup();
    const calls = await openAdd({ "POST /api/plants": plant() });
    await pickSpecies(user, "mon", "Monstera");
    await openDetails(user);
    await user.click(screen.getByRole("button", { name: strings.plants.origins.cutting }));
    await user.type(screen.getByLabelText(strings.plants.cultivar), "Albo");
    await user.type(screen.getByLabelText(strings.plants.notes), "Near the window");
    await user.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    await waitFor(() =>
      expect(post(calls)).toMatchObject({
        origin: "cutting",
        stage: "rooting",
        cultivar: "Albo",
        notes: "Near the window",
        new_home: { kind: "soil_pot", location_id: ROOM.id },
      }),
    );
  });

  it("Just for looks sends display and hides Growth stage", async () => {
    const user = userEvent.setup();
    const calls = await openAdd({ "POST /api/plants": plant() });
    await pickSpecies(user, "mon", "Monstera");
    await openDetails(user);
    expect(screen.getByLabelText(strings.plants.stage)).toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: strings.shortAdd.justForLooks }));
    expect(screen.queryByLabelText(strings.plants.stage)).toBeNull();
    await user.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    await waitFor(() => expect(post(calls)).toMatchObject({ tracking: "display" }));
  });

  it("has no Price with Costs off", async () => {
    await openAdd({ "GET /api/settings": settingsFixture({ extras: { costs: false } }) });
    await waitFor(() => expect(screen.queryByLabelText(strings.costs.price.label)).toBeNull());
  });
});

describe("AddPlant rooms and price", () => {
  it("a failed rooms load shows the error with a retry, never the first-run form", async () => {
    const user = userEvent.setup();
    let fail = true;
    const calls = mockApi({
      ...base,
      "GET /api/locations": () => (fail ? httpError(500, "boom", "internal") : [ROOM]),
    });
    renderAt(<AddPlant />, { path: "/plants/new", url: "/plants/new" });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /What is it/ })).toBeNull();
    expect(screen.queryByDisplayValue(strings.shortAdd.home)).toBeNull();
    fail = false;
    await user.click(screen.getByRole("button", { name: strings.actions.tryAgain }));
    expect(await screen.findByRole("textbox", { name: /What is it/ })).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("a price that fails to save doesn't make the plant twice", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...base,
      "POST /api/plants": { id: "new-plant" },
      "PUT /api/prices/plant/new-plant": httpError(500, "boom", "internal"),
    });
    renderAt(<AddPlant />, { path: "/plants/new", url: "/plants/new" });
    await user.type(await screen.findByRole("textbox", { name: /What is it/ }), "mon");
    await user.click(screen.getByRole("radio", { name: "Monstera" }));
    await user.type(screen.getByLabelText(strings.costs.price.label), "12");
    await user.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.filter((c) => c.method === "POST" && c.path === "/api/plants")).toHaveLength(1);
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

describe("AddPlant dialog: the new-kind step", () => {
  const mk = (extra: Record<string, unknown> = {}) => {
    const kinds: unknown[] = [...species];
    const calls = mockApi({
      ...base,
      "GET /api/species": () => kinds,
      "POST /api/species": (b: unknown) => {
        const made = { ...(b as object), source: "custom", edited: false };
        kinds.push(made);
        return made;
      },
      ...extra,
    });
    return calls;
  };
  const what = () => screen.findByRole("textbox", { name: new RegExp(strings.shortAdd.what) });
  const toStep2 = async (user: ReturnType<typeof userEvent.setup>, typed = "Kentia") => {
    await user.type(await what(), typed);
    await user.click(screen.getByRole("button", { name: strings.shortAdd.notInList }));
  };

  it("focus lands on the plant's name after Add kind, and after using the existing kind", async () => {
    const user = userEvent.setup();
    mk();
    renderAt(<AddPlantSheet open onClose={() => {}} />, { path: "/plants", url: "/plants" });
    await toStep2(user);
    await user.click(screen.getByRole("button", { name: strings.kinds.submit }));
    const name = await screen.findByLabelText(strings.shortAdd.name);
    await waitFor(() => expect(document.activeElement).toBe(name));
  });

  it("focus lands on the plant's name after 'use the existing one'", async () => {
    const user = userEvent.setup();
    const kentia = { ...species[1]!, id: "kentia", names: { common: "Kentia" }, source: "custom", edited: false };
    mk({ "GET /api/species": [...species, kentia] });
    renderAt(<AddPlantSheet open onClose={() => {}} />, { path: "/plants", url: "/plants" });
    await toStep2(user, "Snake");
    const dialog = screen.getByRole("dialog", { name: strings.kinds.title });
    await user.clear(within(dialog).getByLabelText(strings.kinds.name));
    await user.type(within(dialog).getByLabelText(strings.kinds.name), "Kentia");
    await user.click(await within(dialog).findByRole("link", { name: strings.species.pickExisting("Kentia") }));
    const name = await screen.findByLabelText(strings.shortAdd.name);
    expect(name).toHaveValue("Kentia");
    await waitFor(() => expect(document.activeElement).toBe(name));
  });

  it("Escape on the kind step goes back to the plant with nothing lost; on the plant step it closes", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mk();
    renderAt(<AddPlantSheet open onClose={onClose} />, { path: "/plants", url: "/plants" });
    await toStep2(user);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: strings.plants.add })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: new RegExp(strings.shortAdd.what) })).toHaveValue("Kentia");
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("a failed Add kind stays on the kind step and keeps the plant draft", async () => {
    const user = userEvent.setup();
    mk({ "POST /api/species": httpError(500, "boom", "internal") });
    renderAt(<AddPlantSheet open onClose={() => {}} />, { path: "/plants", url: "/plants" });
    await toStep2(user);
    await user.click(screen.getByRole("button", { name: strings.kinds.submit }));
    expect(await screen.findByText(strings.errors.internal)).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: strings.kinds.title })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: strings.plants.add }));
    expect(screen.getByRole("textbox", { name: new RegExp(strings.shortAdd.what) })).toHaveValue("Kentia");
  });

  it("from a spot in a water system the new kind grows in water; from a soil pot, in soil", async () => {
    const user = userEvent.setup();
    const sys = system();
    const siteId = sys.sites[0]!.id;
    mk({ "GET /api/systems": [sys] });
    const { unmount } = renderAt(<AddPlantSheet open siteId={siteId} onClose={() => {}} />, {
      path: "/plants",
      url: "/plants",
    });
    await toStep2(user);
    expect(screen.getByRole("button", { name: strings.kinds.growsIn.hydro })).toHaveAttribute("aria-pressed", "true");
    unmount();
    mk({ "GET /api/systems": [{ ...sys, type: "soil_pot" }] });
    renderAt(<AddPlantSheet open siteId={siteId} onClose={() => {}} />, { path: "/plants", url: "/plants" });
    await toStep2(user);
    expect(screen.getByRole("button", { name: strings.kinds.growsIn.soil })).toHaveAttribute("aria-pressed", "true");
  });
});
