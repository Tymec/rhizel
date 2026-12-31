import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { shortDay } from "../src/components/care/careWords";
import { History } from "../src/pages/History";
import { Plant } from "../src/pages/Plant";
import { strings } from "../src/strings";
import {
  AREA_ID,
  affects,
  area,
  batch,
  photoEvent,
  plant,
  ROOM,
  SYS_ID,
  species,
  system,
  VESSEL_ID,
  vessel,
} from "./fixtures";
import { setMedia, setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

const P = plant();
const pid = P.id;
const journal = (i: number) => ({
  id: `journal:j${i}`,
  time: `2026-11-0${i}T10:00:00Z`,
  kind: "journal",
  data: { journal_id: `j${i}`, text: `Note ${i}` },
});
const harvests = {
  harvests: [],
  stats: {
    harvests: 0,
    total_count: 0,
    total_weight_g: 0,
    best_g: null,
    worst_g: null,
    average_g: null,
    per_week: [],
    biggest_fruit_g: null,
    smallest_fruit_g: null,
    average_fruit_g: null,
  },
};

function api(extra: Record<string, unknown> = {}, p = P) {
  return mockApi({
    [`GET /api/plants/${pid}`]: p,
    "GET /api/species": species,
    [`GET /api/species/${p.species.id}`]: species[0],
    [`GET /api/systems/${SYS_ID}`]: system(),
    "GET /api/systems": [system()],
    "GET /api/locations": [ROOM],
    "GET /api/areas": [],
    "GET /api/affects": [],
    "GET /api/vessels": [vessel()],
    "GET /api/plants": [p],
    [`GET /api/plants/${pid}/timeline`]: [1, 2, 3, 4, 5, 6, 7].map(journal).reverse(),
    [`GET /api/plants/${pid}/harvests`]: harvests,
    [`GET /api/plants/${pid}/health-issues`]: [],
    ...extra,
  });
}
const open = () => renderAt(<Plant />, { path: "/plants/:id", url: `/plants/${pid}` });

describe("Plant page", () => {
  it("does not request an empty species id while the plant is loading", async () => {
    const calls = api();
    open();
    await screen.findByRole("heading", { name: P.name });
    expect(calls.some((c) => c.path === "/api/species/")).toBe(false);
  });

  it("shows the last five history entries and links to all", async () => {
    api();
    open();
    const history = await screen.findByRole("region", { name: strings.plant.history });
    await waitFor(() => expect(within(history).getAllByRole("button", { name: /Note \d/ })).toHaveLength(5));
    expect(within(history).getByRole("link", { name: strings.plant.seeAll(7) })).toHaveAttribute(
      "href",
      `/plants/${pid}/history`,
    );
  });

  it("double tap saves once", async () => {
    const user = userEvent.setup();
    const calls = api({ [`POST /api/plants/${pid}/harvests`]: { id: "h1", record: false } });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.moreCare }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Harvest/ }));
    const save = screen.getByRole("button", { name: strings.harvest.save });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
  });

  it.each([
    {
      name: "note",
      go: async (u: ReturnType<typeof userEvent.setup>) => u.click(await screen.findByRole("button", { name: /Note/ })),
      post: `/api/plants/${pid}/journal`,
      reply: { id: "j9" },
      fill: async (u: ReturnType<typeof userEvent.setup>) =>
        u.type(within(screen.getByRole("dialog")).getByRole("textbox"), "hi"),
      save: strings.plant.noteSave,
    },
    {
      name: "health issue",
      go: async (u: ReturnType<typeof userEvent.setup>) => {
        await u.click(await screen.findByRole("button", { name: strings.plantFocus.moreCare }));
        await u.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Health problem/ }));
      },
      post: `/api/plants/${pid}/health-issues`,
      reply: { id: "i1" },
      fill: async (u: ReturnType<typeof userEvent.setup>) =>
        u.type(screen.getByLabelText(strings.plant.healthName), "aphids"),
      save: strings.plant.healthSave,
    },
    {
      name: "move",
      go: async (u: ReturnType<typeof userEvent.setup>) => {
        await u.click(await screen.findByRole("button", { name: strings.plantFocus.menu }));
        await u.click(within(screen.getByRole("dialog")).getByRole("button", { name: strings.plant.tiles.move }));
      },
      post: `/api/plants/${pid}/move`,
      reply: { plant: P, emptied_vessel: null },
      fill: async (u: ReturnType<typeof userEvent.setup>) =>
        u.click(await screen.findByRole("radio", { name: "Row 2 · spot 3, free" })),
      save: strings.picker.moveHere,
    },
  ])("double tap saves the $name once", async ({ go, post, reply, fill, save }) => {
    const user = userEvent.setup();
    const calls = api({ [`POST ${post}`]: reply });
    open();
    await go(user);
    await fill(user);
    const button = within(screen.getByRole("dialog")).getByRole("button", { name: save });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("double tap ends the plant once", async () => {
    const user = userEvent.setup();
    const calls = api({ [`POST /api/plants/${pid}/end`]: { plant: plant({ status: "dead" }), emptied_vessel: null } });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.menu }));
    await user.click(screen.getByRole("button", { name: strings.plant.end }));
    const button = screen.getByRole("button", { name: strings.plant.endSave });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("names the seed batch it came from and links to it", async () => {
    const b = batch({ cultivar: "Moneymaker", sown_at: "2026-12-08" });
    api({ [`GET /api/seed-batches/${b.id}`]: b }, plant({ origin_batch_id: b.id }));
    open();
    const link = await screen.findByRole("link", { name: "From seed batch: Moneymaker, sown 8 Dec" });
    expect(link).toHaveAttribute("href", `/batches/${b.id}`);
  });

  it("puts a plant from a batch back and opens the batch", async () => {
    const user = userEvent.setup();
    const B = "88888888-8888-4888-8888-888888888888";
    const fromBatch = plant({ origin_batch_id: B });
    const calls = api({ [`POST /api/plants/${pid}/ungraduate`]: { batch: { id: B }, plant_id: pid } }, fromBatch);
    const { router } = open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.menu }));
    await user.click(screen.getByRole("button", { name: strings.plant.putBack }));
    const dialog = screen.getByRole("dialog", { name: strings.plant.putBack });
    expect(within(dialog).getByText(strings.plant.putBackHint("Habanero 1", "Habanero"))).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: strings.plant.putBack }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/batches/${B}`));
    expect(calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([`/api/plants/${pid}/ungraduate`]);
  });

  it("shows a refused put-back inline; no button for a plant not from a batch", async () => {
    const user = userEvent.setup();
    const message = "Habanero 1 has harvests. Only a plant with nothing but photos and notes can go back to its batch.";
    api({ [`POST /api/plants/${pid}/ungraduate`]: httpError(409, message) }, plant({ origin_batch_id: "b1" }));
    const { unmount } = open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.menu }));
    await user.click(screen.getByRole("button", { name: strings.plant.putBack }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: strings.plant.putBack }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    unmount();

    api();
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.menu }));
    expect(screen.getByRole("button", { name: strings.plant.end })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings.plant.putBack })).not.toBeInTheDocument();
  });

  it("edit details saves only what changed", async () => {
    const user = userEvent.setup();
    const calls = api({ [`PATCH /api/plants/${pid}`]: plant({ name: "Big pepper" }) });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.menu }));
    await user.click(screen.getByRole("button", { name: strings.plant.editDetails }));
    const name = await screen.findByLabelText(strings.plants.name);
    expect(name).toHaveValue(P.name);
    await user.clear(name);
    await user.type(name, "Big pepper");
    await user.type(screen.getByLabelText(strings.plants.cultivar), "{Control>}a{/Control}Habanero");
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Big pepper", cultivar: "Habanero" }),
    );
    expect(await screen.findByText(strings.plant.toasts.details)).toBeInTheDocument();
  });

  it("undo deletes the harvest", async () => {
    const user = userEvent.setup();
    const calls = api({
      [`POST /api/plants/${pid}/harvests`]: { id: "h1", record: false },
      [`DELETE /api/plants/${pid}/harvests/h1`]: undefined,
    });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.moreCare }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Harvest/ }));
    await user.click(screen.getByRole("button", { name: strings.harvest.save }));
    await user.click(await screen.findByRole("button", { name: strings.actions.undo }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "DELETE" && c.path === `/api/plants/${pid}/harvests/h1`)).toBe(true),
    );
  });

  it("offers to archive the emptied vessel after a move", async () => {
    const user = userEvent.setup();
    const calls = api({
      [`POST /api/plants/${pid}/move`]: { plant: P, emptied_vessel: { id: VESSEL_ID, name: "Cube tray" } },
      [`PATCH /api/vessels/${VESSEL_ID}`]: vessel({ status: "archived" }),
    });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.menu }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: strings.plant.tiles.move }));
    await user.click(await screen.findByRole("radio", { name: "Row 2 · spot 3, free" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: strings.picker.moveHere }));
    await user.click(await screen.findByRole("button", { name: strings.plant.archive }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "archived" }));
  });

  it("the move button names the picked spot", async () => {
    const user = userEvent.setup();
    api();
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.menu }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: strings.plant.tiles.move }));
    const dialog = await screen.findByRole("dialog");
    const foot = dialog.querySelector(".sheet-foot") as HTMLElement;
    expect(within(foot).getByRole("button", { name: strings.picker.moveHere })).toBeDisabled();
    expect(within(foot).getByText(/Row 1 · spot 1$/)).toBeInTheDocument();
    await user.click(await within(dialog).findByRole("radio", { name: "Row 2 · spot 3, free" }));
    expect(within(foot).getByRole("button", { name: strings.picker.moveHere })).toBeEnabled();
    expect(within(foot).getByText(/Row 2 · spot 3$/)).toBeInTheDocument();
  });

  it("a refused move rolls back and keeps the picker open", async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    api({
      [`POST /api/plants/${pid}/move`]: async () => {
        await gate;
        return httpError(409, "Someone is already in Row 2 · spot 3.");
      },
    });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.menu }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: strings.plant.tiles.move }));
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("radio", { name: /Cube tray/ }));
    await user.click(within(dialog).getByRole("button", { name: strings.picker.moveHere }));
    // Optimistic: the place chip changes before the server answers…
    expect(await screen.findByText("Cube tray", { selector: ".chip-pill" })).toBeInTheDocument();
    release();
    // …and snaps back when it refuses.
    expect(await within(dialog).findByText("Someone is already in Row 2 · spot 3.")).toBeInTheDocument();
    expect(screen.getByText("DWC tote A", { selector: ".chip-pill" })).toBeInTheDocument();
  });

  it("hides move, stage and end for an ended plant", async () => {
    api({}, plant({ status: "dead", ended_at: "2026-11-01T00:00:00Z", placement: null }));
    open();
    await screen.findByRole("button", { name: /Note/ });
    expect(screen.queryByRole("button", { name: /Move/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Stage/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /More/ })).toBeNull();
  });

  it("a failed photo upload keeps the caption and shows the error", async () => {
    const user = userEvent.setup();
    api();
    open();
    await user.click(await screen.findByRole("button", { name: /Photo/ }));
    await user.upload(screen.getByLabelText(strings.photo.choose), new File(["x"], "leaf.jpg", { type: "image/jpeg" }));
    await user.type(screen.getByLabelText(strings.photo.caption), "First flower");
    await user.click(screen.getByRole("button", { name: strings.photo.upload }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText(strings.photo.caption)).toHaveValue("First flower");
  });
});

describe("Plant page care", () => {
  const today = new Date().toLocaleDateString("sv");
  const k = (kind: string, over: object = {}) => ({
    kind,
    rule_id: `r-${kind}`,
    every_days: 3,
    learned: false,
    text: null,
    last_done: today,
    due: null,
    state: "ok",
    ...over,
  });
  const careStatus = (systemName = "DWC tote A") => [
    { scope: { type: "plant", id: pid, name: P.name }, kinds: [] },
    {
      scope: { type: "system", id: SYS_ID, name: systemName },
      kinds: [
        k("top_up"),
        k("reservoir_change"),
        k("reading"),
        k("calibrate"),
        k("clean", { every_days: null, state: "none" }),
      ],
    },
  ];
  const fourDaysAgo = new Date(Date.now() - 4 * 86_400_000).toISOString();

  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("sv");
  const potStatus = (...kinds: object[]) => [
    { scope: { type: "plant", id: pid, name: P.name }, kinds: [] },
    { scope: { type: "system", id: SYS_ID, name: "Basil pot" }, kinds },
  ];
  const stage = () => ({ "GET /api/readings/latest": {} });

  it("the phone has no care tile grid: Note, Photo and More care, then one focus button", async () => {
    api({ "GET /api/care/status": careStatus(), ...stage() });
    open();
    await screen.findByRole("button", { name: strings.plantFocus.moreCare });
    for (const name of [strings.plant.tiles.note, strings.plant.tiles.photo])
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    for (const name of [/^Top up/, /^Nutrient change/, /Health/, /^Stage/, /^Move/])
      expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("logs the due water on the pot with an Undo toast", async () => {
    const user = userEvent.setup();
    const calls = api({
      "GET /api/care/status": potStatus(k("water", { state: "overdue", due: inDays(0), last_done: inDays(-4) })),
      "POST /api/maintenance": { id: "m1", time: new Date().toISOString(), scope: { type: "system", id: SYS_ID } },
      "DELETE /api/maintenance/m1": undefined,
      ...stage(),
    });
    open();
    expect(await screen.findByText(strings.plantFocus.due("Water"))).toBeInTheDocument();
    expect(screen.getByText(strings.plantFocus.lastDone(4, "Watered"))).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Watered" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST" && c.path === "/api/maintenance")?.body).toMatchObject({
        scope_type: "system",
        scope_id: SYS_ID,
        kind: "water",
      }),
    );
    expect(await screen.findByRole("button", { name: strings.actions.undo })).toBeInTheDocument();
    // The only plant in the pot is named in the toast; the pot is secondary.
    expect(await screen.findByText(/ · Habanero 1$/)).toBeInTheDocument();
  });

  it("says how late a reminder is, and the most late one leads", async () => {
    api({
      "GET /api/care/status": potStatus(
        k("water", { state: "overdue", due: inDays(0) }),
        k("fertilize", { state: "overdue", due: inDays(-3) }),
      ),
      ...stage(),
    });
    open();
    expect(await screen.findByText(strings.plantFocus.late("Feed", 3))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fed" })).toBeInTheDocument();
  });

  it("with nothing due there is no button, and Coming up lists the next reminders", async () => {
    api({
      "GET /api/care/status": potStatus(
        k("water", { state: "ok", due: inDays(3) }),
        k("fertilize", { state: "ok", due: inDays(9) }),
      ),
      ...stage(),
    });
    open();
    expect(await screen.findByText(strings.plantFocus.nothing("Water", 3))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Watered" })).toBeNull();
    const list = screen.getByRole("region", { name: strings.plantFocus.comingUp });
    expect(within(list).getByRole("button", { name: /Feed/ })).toHaveTextContent("in 9 days");
    expect(within(list).queryByRole("button", { name: /^Water/ })).toBeNull();
  });

  it("a plant with no reminders has no focus card and no Coming up", async () => {
    api({ "GET /api/care/status": potStatus(k("clean", { every_days: null, state: "none" })), ...stage() });
    open();
    await screen.findByRole("button", { name: strings.plantFocus.moreCare });
    expect(screen.queryByRole("region", { name: strings.plantFocus.focusLabel })).toBeNull();
    expect(screen.queryByRole("region", { name: strings.plantFocus.comingUp })).toBeNull();
  });

  it("the ··· menu holds Edit details, Move and End", async () => {
    const user = userEvent.setup();
    api();
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.menu }));
    const dialog = await screen.findByRole("dialog");
    for (const name of [strings.plant.editDetails, strings.plant.tiles.move, strings.plant.end])
      expect(within(dialog).getByRole("button", { name })).toBeInTheDocument();
  });

  it("More care groups every care kind and The plant, with Harvest only when allowed", async () => {
    const user = userEvent.setup();
    api({ "GET /api/care/status": careStatus(), ...stage() });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.moreCare }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: /^Calibrate/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /^Adjust pH/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /^Top up/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("region", { name: strings.plantFocus.thePlant })).toBeInTheDocument();
    for (const name of [/^Harvest/, /^Health problem/, /^New stage/])
      expect(within(dialog).getByRole("button", { name })).toBeInTheDocument();
  });

  it("More care has no Harvest for a plant not grown for harvest", async () => {
    const user = userEvent.setup();
    api({ [`GET /api/species/${P.species.id}`]: { ...species[0], harvest: false } });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.moreCare }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: /^Health problem/ })).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).queryByRole("button", { name: /^Harvest/ })).toBeNull());
  });

  it("About this plant is closed and holds the stage and targets", async () => {
    api();
    open();
    const fold = (await screen.findByText(strings.plantFocus.aboutPlant)).closest("details")!;
    expect(fold).not.toHaveAttribute("open");
    expect(await within(fold).findByText(strings.plant.careTargets)).toBeInTheDocument();
    expect(within(fold).getByRole("button", { name: new RegExp(strings.plantFocus.change) })).toBeInTheDocument();
  });

  it("a soil pot has no water-chemistry targets to show or edit", async () => {
    api({ [`GET /api/systems/${SYS_ID}`]: system({ type: "soil_pot", layout: { type: "single" } }), ...stage() });
    open();
    const fold = (await screen.findByText(strings.plantFocus.aboutPlant)).closest("details")!;
    await within(fold).findByRole("button", { name: new RegExp(strings.plantFocus.change) });
    expect(within(fold).queryByText(strings.plant.careTargets)).toBeNull();
    expect(within(fold).queryByRole("button", { name: strings.plant.editOverrides })).toBeNull();
  });

  it("About this plant names the species, and so does the line under a name that doesn't", async () => {
    api();
    open();
    const fold = (await screen.findByText(strings.plantFocus.aboutPlant)).closest("details")!;
    const row = within(fold).getByText(strings.plantFocus.species).closest(".kit-row")!;
    expect(row).toHaveTextContent("Habanero");
    expect(row).toHaveTextContent("Capsicum chinense");
    // "Habanero 1" already says what it is: the line under it starts with the variety.
    expect(screen.getByText(/^Orange · /)).toBeInTheDocument();
  });

  it("a plant with a name of its own says what it is under the name", async () => {
    api({}, plant({ name: "Fred" }));
    open();
    expect(await screen.findByText(/^Habanero · Orange · /)).toBeInTheDocument();
  });

  it("More care lists the reminded kinds first", async () => {
    const user = userEvent.setup();
    api({
      "GET /api/care/status": potStatus(k("water", { state: "overdue", due: inDays(0) }), k("fertilize")),
      ...stage(),
    });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.moreCare }));
    const care = within(screen.getByRole("dialog")).getByRole("region", { name: strings.plantFocus.care });
    await waitFor(() => expect(within(care).getAllByRole("button").length).toBeGreaterThan(3));
    const names = within(care)
      .getAllByRole("button")
      .map((b) => b.querySelector("b")?.textContent);
    expect(names.slice(0, 3)).toEqual(["Water", "Feed", "Prune"]);
  });

  it("More care shows a kind once, and a soil pot isn't offered pH or EC", async () => {
    const user = userEvent.setup();
    const none = { every_days: null, state: "none", last_done: null };
    api({
      [`GET /api/systems/${SYS_ID}`]: system({ type: "soil_pot", layout: { type: "single" } }),
      "GET /api/care/status": potStatus(
        k("clean", none),
        k("water", { state: "overdue", due: inDays(0) }),
        k("repot", none),
        k("prune", none),
      ),
      ...stage(),
    });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.moreCare }));
    const care = within(screen.getByRole("dialog")).getByRole("region", { name: strings.plantFocus.care });
    await waitFor(() => expect(within(care).getAllByRole("button").length).toBeGreaterThan(3));
    const names = within(care)
      .getAllByRole("button")
      .map((b) => b.querySelector("b")?.textContent);
    // The reminded one leads, then the pot's kinds without a reminder, then what is always offered.
    expect(names.slice(0, 4)).toEqual(["Water", "Clean", "Repot", "Prune"]);
    expect(new Set(names).size).toBe(names.length);
    await waitFor(() => expect(within(care).queryByRole("button", { name: /^Adjust pH/ })).toBeNull());
    expect(within(care).queryByRole("button", { name: /^Adjust EC/ })).toBeNull();
    expect(within(care).getByRole("button", { name: /^Flush/ })).toBeInTheDocument();
  });

  it("open issues still sit above the focus card", async () => {
    const issue = {
      id: "i1",
      name: "Aphids",
      started_at: "2026-11-01T00:00:00Z",
      resolved_at: null,
      treatments: [],
    };
    api({
      [`GET /api/plants/${pid}/health-issues`]: [issue],
      "GET /api/care/status": potStatus(k("water", { state: "overdue", due: inDays(0) })),
      ...stage(),
    });
    open();
    const aphids = await screen.findByText("Aphids");
    const focus = await screen.findByRole("region", { name: strings.plantFocus.focusLabel });
    expect(aphids.compareDocumentPosition(focus) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("an ended plant has no focus card and no More care, and keeps its history", async () => {
    api(
      { "GET /api/care/status": potStatus(k("water", { state: "overdue", due: inDays(0) })), ...stage() },
      plant({ status: "dead", ended_at: "2026-11-01T00:00:00Z", placement: null }),
    );
    open();
    await screen.findByRole("region", { name: strings.plant.history });
    expect(screen.queryByRole("region", { name: strings.plantFocus.focusLabel })).toBeNull();
    expect(screen.queryByRole("button", { name: strings.plantFocus.moreCare })).toBeNull();
    expect(screen.getByRole("button", { name: strings.plant.bringBack.action })).toBeInTheDocument();
  });

  const B = strings.plant.bringBack;
  const ended = () => plant({ status: "dead", ended_at: "2026-11-01T00:00:00Z", placement: null });
  const spot = { type: "site", id: "99999999-9999-4999-8999-999999999999" };
  const bringBackApi = (old: Record<string, unknown>) =>
    api(
      {
        [`GET /api/plants/${pid}/bring-back`]: {
          old_place: { target: spot, label: "Rail · spot A2", taken_by: null, gone: false, revives: false, ...old },
        },
        [`POST /api/plants/${pid}/bring-back`]: { plant: plant(), emptied_vessel: null },
      },
      ended(),
    );
  const posted = (calls: ReturnType<typeof api>) => calls.find((c) => c.method === "POST");

  it("brings a plant back unplaced unless another place is picked", async () => {
    const user = userEvent.setup();
    const calls = bringBackApi({});
    open();
    await user.click(await screen.findByRole("button", { name: B.action }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByRole("radio", { name: new RegExp(B.unplaced) })).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: B.action }));
    await waitFor(() => expect(posted(calls)?.body).toEqual({}));
  });

  it("brings a plant back to its old place", async () => {
    const user = userEvent.setup();
    const calls = bringBackApi({});
    open();
    await user.click(await screen.findByRole("button", { name: B.action }));
    const dialog = screen.getByRole("dialog");
    await user.click(await within(dialog).findByRole("radio", { name: /spot A2/ }));
    await user.click(within(dialog).getByRole("button", { name: B.action }));
    await waitFor(() => expect(posted(calls)?.body).toEqual({ target: spot }));
  });

  it("greys out an old place that is taken", async () => {
    const user = userEvent.setup();
    bringBackApi({ taken_by: "Mint 1" });
    open();
    await user.click(await screen.findByRole("button", { name: B.action }));
    expect(await screen.findByRole("radio", { name: /spot A2/ })).toBeDisabled();
    expect(screen.getByText(B.oldTaken("Mint 1"))).toBeInTheDocument();
  });

  it("offers Undo after ending", async () => {
    const user = userEvent.setup();
    const calls = api({
      [`POST /api/plants/${pid}/end`]: { plant: plant({ status: "dead" }), emptied_vessel: null },
      [`POST /api/plants/${pid}/bring-back`]: { plant: plant(), emptied_vessel: null },
    });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.menu }));
    await user.click(screen.getByRole("button", { name: strings.plant.end }));
    await user.click(screen.getByRole("button", { name: strings.plant.endSave }));
    await user.click(await screen.findByRole("button", { name: strings.actions.undo }));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith("/bring-back"))?.body).toEqual({ undo: true }));
  });

  it("Undo after ending takes the question about the emptied vessel away", async () => {
    const user = userEvent.setup();
    let ended = false;
    api({
      [`GET /api/plants/${pid}`]: () => plant(ended ? { status: "dead" } : {}),
      [`POST /api/plants/${pid}/end`]: () => {
        ended = true;
        return { plant: plant({ status: "dead" }), emptied_vessel: { id: "v1", name: "Jar" } };
      },
      [`POST /api/plants/${pid}/bring-back`]: () => {
        ended = false;
        return { plant: plant(), emptied_vessel: null };
      },
    });
    open();
    await user.click(await screen.findByRole("button", { name: strings.plantFocus.menu }));
    await user.click(screen.getByRole("button", { name: strings.plant.end }));
    await user.click(screen.getByRole("button", { name: strings.plant.endSave }));
    expect(await screen.findByText(strings.plant.archivePrompt("Jar"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: strings.plant.keep })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: strings.actions.undo, hidden: true }));
    await waitFor(() => expect(screen.queryByText(strings.plant.archivePrompt("Jar"))).toBeNull());
  });

  it("a display plant shows no stage anywhere", async () => {
    const user = userEvent.setup();
    api({}, plant({ tracking: "display" }));
    open();
    const fold = (await screen.findByText(strings.plantFocus.aboutPlant)).closest("details")!;
    expect(within(fold).queryByRole("button", { name: new RegExp(strings.plantFocus.change) })).toBeNull();
    await user.click(screen.getByRole("button", { name: strings.plantFocus.moreCare }));
    expect(within(screen.getByRole("dialog")).queryByRole("button", { name: /^New stage/ })).toBeNull();
  });

  it("readings card flags out-of-range values", async () => {
    api({
      "GET /api/care/status": careStatus(),
      "GET /api/readings/latest": { ph: { value: 6.1, time: fourDaysAgo }, ec: { value: 2.6, time: fourDaysAgo } },
      [`GET /api/species/${P.species.id}`]: {
        ...species[0],
        profiles: { fruiting: { ph: [5.8, 6.3], ec: [1.8, 2.4] } },
      },
    });
    open();
    const card = await screen.findByRole("region", { name: strings.readings.title });
    const ec = await within(card).findByText("2.6");
    expect(ec.closest(".reading-row")).toHaveAttribute("data-out", "true");
    expect(within(card).getByText("6.1").closest(".reading-row")).toHaveAttribute("data-out", "false");
    expect(within(card).getByText(strings.readings.measured("4 d ago"))).toBeInTheDocument();
  });
});

describe("History", () => {
  it("history can show only care", async () => {
    const user = userEvent.setup();
    mockApi({
      [`GET /api/plants/${pid}`]: P,
      [`GET /api/plants/${pid}/timeline`]: [
        {
          id: "maintenance:m1",
          time: "2026-11-05T10:00:00Z",
          kind: "maintenance",
          data: { kind: "top_up", litres: 2, scope_name: "DWC tote A" },
        },
        journal(1),
      ],
    });
    renderAt(<History />, { path: "/plants/:id/history", url: `/plants/${pid}/history` });
    await screen.findByText("Note 1");
    await user.click(screen.getByRole("button", { name: strings.history.filters.care }));
    expect(screen.queryByText("Note 1")).toBeNull();
    expect(screen.getByText("Top up · 2 L · DWC tote A")).toBeInTheDocument();
  });

  it("history entry can be deleted", async () => {
    const user = userEvent.setup();
    let events = [journal(2), journal(1)];
    const calls = mockApi({
      [`GET /api/plants/${pid}`]: P,
      [`GET /api/plants/${pid}/timeline`]: () => events,
      [`DELETE /api/plants/${pid}/journal/j2`]: () => {
        events = events.filter((e) => e.id !== "journal:j2");
        return undefined;
      },
    });
    renderAt(<History />, { path: "/plants/:id/history", url: `/plants/${pid}/history` });
    await user.click(await screen.findByRole("button", { name: /Note 2/ }));
    await user.click(screen.getByRole("button", { name: strings.history.deleteNote }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Note 2/ })).toBeNull());
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
    expect(screen.getByText("November 2026")).toBeInTheDocument();
  });

  it("undo after deleting a note restores it (photos and all) instead of re-posting the text", async () => {
    const user = userEvent.setup();
    let events = [journal(2), journal(1)];
    const calls = mockApi({
      [`GET /api/plants/${pid}`]: P,
      [`GET /api/plants/${pid}/timeline`]: () => events,
      [`DELETE /api/plants/${pid}/journal/j2`]: () => {
        events = events.filter((e) => e.id !== "journal:j2");
        return undefined;
      },
      [`POST /api/plants/${pid}/journal/j2/restore`]: () => {
        events = [journal(2), journal(1)];
        return undefined;
      },
    });
    renderAt(<History />, { path: "/plants/:id/history", url: `/plants/${pid}/history` });
    await user.click(await screen.findByRole("button", { name: /Note 2/ }));
    await user.click(screen.getByRole("button", { name: strings.history.deleteNote }));
    await user.click(await screen.findByRole("button", { name: strings.actions.undo }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path === `/api/plants/${pid}/journal/j2/restore`)).toBe(true),
    );
    expect(calls.some((c) => c.method === "POST" && c.path === `/api/plants/${pid}/journal`)).toBe(false);
    expect(await screen.findByRole("button", { name: /Note 2/ })).toBeInTheDocument();
  });
});

describe("Plant page on wide screens", () => {
  const week = (d: Date) => {
    const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
    const y = t.getUTCFullYear();
    return `${y}-W${String(Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 86_400_000 + 1) / 7)).padStart(2, "0")}`;
  };
  const withHarvests = {
    harvests: [
      {
        id: "h1",
        time: new Date().toISOString(),
        count: 4,
        weight_g: 245,
        fruits_g: null,
        quality: null,
        note: null,
        record: false,
      },
    ],
    stats: {
      ...harvests.stats,
      harvests: 1,
      total_count: 4,
      total_weight_g: 245,
      best_g: 245,
      per_week: [{ week: week(new Date()), count: 4, weight_g: 245 }],
      biggest_fruit_g: 61,
      smallest_fruit_g: 61,
      average_fruit_g: 61,
    },
  };

  it("wide plant page shows stats and actions as buttons", async () => {
    setMedia({ "(min-width: 900px)": true, "(prefers-reduced-motion: reduce)": true });
    api({
      [`GET /api/plants/${pid}/harvests`]: withHarvests,
      [`GET /api/plants/${pid}/timeline`]: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(journal).concat(journal(0)).reverse(),
    });
    open();
    expect(await screen.findByRole("button", { name: strings.plant.tiles.harvest })).toBeInTheDocument();
    expect((await screen.findByText(strings.plant.harvested)).closest(".stat-tile")).toHaveTextContent("245 g");
    const history = screen.getByRole("region", { name: strings.plant.history });
    await waitFor(() => expect(within(history).getAllByRole("button", { name: /^Note \d/ })).toHaveLength(8));
    expect(within(history).getByRole("link", { name: strings.plant.seeAll(10) })).toBeInTheDocument();
  });

  it("a species not grown for harvest offers no Harvest button", async () => {
    setMedia({ "(min-width: 900px)": true, "(prefers-reduced-motion: reduce)": true });
    api({ [`GET /api/species/${P.species.id}`]: { ...species[0], harvest: false } });
    open();
    await screen.findByRole("button", { name: strings.plant.tiles.note });
    await waitFor(() => expect(screen.queryByRole("button", { name: strings.plant.tiles.harvest })).toBeNull());
  });

  it("per week and best week wait for 3 harvest weeks", async () => {
    setWide(true);
    api({ [`GET /api/plants/${pid}/harvests`]: withHarvests });
    open();
    expect(await screen.findByText(strings.plant.harvested)).toBeInTheDocument();
    expect(screen.queryByText(strings.plant.perWeekCap)).not.toBeInTheDocument();
    expect(screen.queryByText(strings.plant.bestWeekCap)).not.toBeInTheDocument();
  });

  it("shows per week and best week from 3 harvest weeks", async () => {
    setWide(true);
    const per_week = [
      { week: "2026-W40", count: 2, weight_g: 100 },
      { week: "2026-W41", count: 2, weight_g: 300 },
      { week: week(new Date()), count: 4, weight_g: 245 },
    ];
    api({
      [`GET /api/plants/${pid}/harvests`]: {
        ...withHarvests,
        stats: { ...withHarvests.stats, total_weight_g: 645, per_week },
      },
    });
    open();
    expect((await screen.findByText(strings.plant.bestWeekCap)).closest(".stat-tile")).toHaveTextContent("300 g");
    expect(screen.getByText(strings.plant.perWeekCap)).toBeInTheDocument();
  });

  it("the phone hero reads variety, room and day, with no stage chip, and no per week yet", async () => {
    setWide(false);
    api({ [`GET /api/plants/${pid}/harvests`]: withHarvests });
    open();
    expect(await screen.findByText(new RegExp(`${ROOM.name} · day \\d+$`))).toBeInTheDocument();
    expect(screen.queryByText(/ · day \d+$/i, { selector: ".chip-pill" })).toBeNull();
    expect(screen.queryByText(strings.plant.perWeekCap)).not.toBeInTheDocument();
    expect(screen.queryByText(strings.plant.bestWeekCap)).not.toBeInTheDocument();
  });

  it("on wide the only filled button is the focus button; Harvest is an outline button", async () => {
    setMedia({ "(min-width: 900px)": true, "(prefers-reduced-motion: reduce)": true });
    const due = new Date().toLocaleDateString("sv");
    api({
      [`GET /api/plants/${pid}/harvests`]: withHarvests,
      "GET /api/care/status": [
        {
          scope: { type: "system", id: SYS_ID, name: "Basil pot" },
          kinds: [
            {
              kind: "water",
              rule_id: "r",
              every_days: 3,
              learned: false,
              text: null,
              last_done: null,
              due,
              state: "overdue",
            },
          ],
        },
      ],
      "GET /api/readings/latest": {},
    });
    open();
    const harvest = await screen.findByRole("button", { name: strings.plant.tiles.harvest });
    expect(harvest).toHaveClass("button-outline");
    await screen.findByRole("button", { name: "Watered" });
    expect(document.querySelectorAll(".button-primary")).toHaveLength(1);
  });

  it("harvest bars cover 8 weeks", async () => {
    setWide(true);
    api({ [`GET /api/plants/${pid}/harvests`]: withHarvests });
    open();
    expect(await screen.findByRole("img", { name: /last 8 weeks/ })).toBeInTheDocument();
  });
});

describe("Plant money card", () => {
  const money = {
    month_minor: 412,
    lifetime_minor: 1633,
    gave_back_minor: 720,
    passed_on: null,
    parts: [{ part: "electricity", minor: 1633, detail: { names: ["LED panel"], more: 0, via: null, batches: [] } }],
    month_parts: [],
    since: "2026-09-02",
    badge: { tier: "behind", pct: 44, line: "Basil 2 owes you 9,13 zł. It's working on it." },
  };
  const plainText = (s: string | null) => (s ?? "").replace(/\s/g, " ");
  afterEach(() => {
    vi.restoreAllMocks();
    setWide(false);
  });

  it.each([false, true])("shows the money card (wide: %s)", async (wide) => {
    vi.spyOn(navigator, "language", "get").mockReturnValue("pl-PL");
    setWide(wide);
    api({ "GET /api/costs/scope": money, "GET /api/settings": { timezone: "UTC", currency: "PLN" } });
    open();
    const name = strings.costs.money.moneySoFar;
    const card = await screen.findByRole("region", { name });
    expect(plainText(card.textContent)).toContain("16,33 zł");
    expect(within(card).getByText("Behind on rent · 44 %")).toBeInTheDocument();
  });

  it.each([false, true])("one Harvests card: values on the phone, the money panel on wide (wide: %s)", async (wide) => {
    vi.spyOn(navigator, "language", "get").mockReturnValue("pl-PL");
    setWide(wide);
    const h = (id: string, time: string, g: number, v: number) => ({
      id,
      time,
      count: null,
      weight_g: g,
      fruits_g: null,
      quality: null,
      note: null,
      record: false,
      value_minor: v,
      value_from: "per_kg",
      override_minor: null,
    });
    api({
      "GET /api/costs/scope": money,
      "GET /api/settings": { timezone: "UTC", currency: "PLN" },
      [`GET /api/species/${P.species.id}/prices`]: [{ id: "m1", from_on: "2026-09-01", per_kg: 40, per_piece: null }],
      [`GET /api/plants/${pid}/harvests`]: {
        harvests: [h("h4", "2026-11-20T10:00:00Z", 50, 200), h("h3", "2026-11-06T10:00:00Z", 45, 180)],
        stats: { ...harvests.stats, harvests: 2, total_weight_g: 95 },
      },
    });
    open();
    await screen.findByRole("region", { name: strings.costs.money.moneySoFar });
    const regions = await screen.findAllByRole("region", { name: strings.plant.harvests });
    expect(regions).toHaveLength(1);
    const card = regions[0]!;
    if (wide) {
      // The wide page leaves the values to the money panel's Harvests line.
      const panel = screen.getByRole("region", { name: strings.costs.money.moneySoFar });
      await waitFor(() => expect(within(panel).getByTestId("money-harvests")).toBeInTheDocument());
      expect(within(card).queryByTestId("harvest-values")).toBeNull();
      return;
    }
    await waitFor(() => expect(plainText(card.textContent)).toContain(`${shortDay("2026-11-20T10:00:00Z")} · 50 g`));
    expect(plainText(card.textContent)).toContain("2,00 zł");
    expect(plainText(card.textContent)).toContain("Valued at 40 zł/kg (habanero, average price).");
    expect(within(card).getByRole("link", { name: strings.costs.harvests.change })).toHaveAttribute(
      "href",
      `/settings/species/${P.species.id}`,
    );
  });

  it("a plant with no money shows no card", async () => {
    const calls = api({
      "GET /api/costs/scope": { ...money, lifetime_minor: 0, gave_back_minor: 0, parts: [], badge: null },
    });
    open();
    await waitFor(() => expect(calls.some((c) => c.path === "/api/costs/scope")).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector("[data-money]")).toBeNull();
  });
});

describe("Plant page: where it sits and what affects it", () => {
  const jar = plant({
    placement: {
      type: "vessel",
      vessel_id: VESSEL_ID,
      vessel_name: "Cuttings jar",
      location_id: ROOM.id,
      area_id: AREA_ID,
      area_name: "Grow shelf",
      since: "2026-09-01T00:00:00Z",
    },
  });
  const inJar = (extra: Record<string, unknown> = {}, p = jar) =>
    api(
      {
        [`GET /api/vessels/${VESSEL_ID}`]: vessel({
          name: "Cuttings jar",
          kind: "jar",
          area_id: AREA_ID,
          area_name: "Grow shelf",
        }),
        "GET /api/areas": [area()],
        ...extra,
      },
      p,
    );

  it("a plant in a vessel gets a Where it sits row with the room and area, and Move opens the move sheet", async () => {
    const user = userEvent.setup();
    inJar();
    open();
    const card = await screen.findByRole("region", { name: strings.plant.whereItSits });
    const row = await within(card).findByRole("link", { name: /Cuttings jar/ });
    expect(row).toHaveAttribute("href", `/vessels/${VESSEL_ID}`);
    expect(row).toHaveTextContent(`Jar · ${ROOM.name} · Grow shelf`);
    await user.click(within(card).getByRole("button", { name: strings.plant.tiles.move }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("lists what reaches the plant, with a Beside badge for a light it sits beside", async () => {
    const calls = inJar({ "GET /api/affects": [affects({ position: "beside" })] });
    open();
    const card = await screen.findByRole("region", { name: strings.gear.affects.title });
    expect(await within(card).findByText("LED panel")).toBeInTheDocument();
    expect(within(card).getByText("Light · 45 W · Grow shelf")).toBeInTheDocument();
    expect(within(card).getByText(strings.gear.affects.beside)).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: strings.gear.equipment.add })).toBeNull();
    expect(calls.some((c) => c.path === "/api/affects")).toBe(true);
    const url = vi
      .mocked(fetch)
      .mock.calls.map(([u]) => new URL(String(u), "http://localhost"))
      .find((u) => u.pathname === "/api/affects")!;
    expect(url.searchParams.get("type")).toBe("plant");
    expect(url.searchParams.get("id")).toBe(pid);
  });

  it("shows no card when nothing reaches the plant", async () => {
    inJar({ "GET /api/affects": [] });
    open();
    await screen.findByRole("region", { name: strings.plant.whereItSits });
    await waitFor(() => expect(screen.queryByRole("region", { name: strings.gear.affects.title })).toBeNull());
  });

  it("an ended plant asks for no affects and shows no card or Where it sits row", async () => {
    const ended = plant({ status: "dead", ended_at: "2026-11-01T00:00:00Z", placement: null });
    const calls = inJar({}, ended);
    open();
    await screen.findByRole("button", { name: /Note/ });
    expect(calls.some((c) => c.path === "/api/affects")).toBe(false);
    expect(screen.queryByRole("region", { name: strings.gear.affects.title })).toBeNull();
    expect(screen.queryByRole("region", { name: strings.plant.whereItSits })).toBeNull();
  });

  it("a grid-site plant keeps the lid map and gets no extra row", async () => {
    api();
    open();
    expect(await screen.findByText(strings.plant.whereItSits)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /DWC tote A · / })).toBeNull();
    expect(screen.queryByRole("region", { name: strings.plant.whereItSits })).toBeNull();
  });

  it("on the phone What affects it follows Where it sits", async () => {
    inJar({ "GET /api/affects": [affects()] });
    open();
    const where = await screen.findByRole("region", { name: strings.plant.whereItSits });
    const card = await screen.findByRole("region", { name: strings.gear.affects.title });
    expect(where.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("Plant photo strip", () => {
  afterEach(() => setWide(false));
  const photoEvents = (n: number) => Array.from({ length: n }, (_, i) => photoEvent(i + 1));

  it.each([false, true])("shows its photos as a strip, with no Photo link in it (wide: %s)", async (wide) => {
    setWide(wide);
    api({ [`GET /api/plants/${pid}/timeline`]: [...photoEvents(2), journal(1)] });
    renderAt(<Plant />, { path: "/plants/:id", url: `/plants/${pid}` });
    const section = await screen.findByRole("region", { name: "Photos" });
    expect(within(section).getAllByRole("button", { name: /^Shot \d$/ })).toHaveLength(2);
    expect(within(section).queryByRole("button", { name: "Photo" })).toBeNull();
    expect(within(section).queryByRole("link")).toBeNull();
  });

  it("has no Photos heading without photos", async () => {
    api();
    renderAt(<Plant />, { path: "/plants/:id", url: `/plants/${pid}` });
    await screen.findByRole("region", { name: strings.plant.history });
    expect(screen.queryByRole("region", { name: "Photos" })).toBeNull();
  });

  it("links See all to the Gallery for its photos", async () => {
    api({ [`GET /api/plants/${pid}/timeline`]: photoEvents(9) });
    renderAt(<Plant />, { path: "/plants/:id", url: `/plants/${pid}` });
    const section = await screen.findByRole("region", { name: "Photos" });
    expect(within(section).getByRole("link", { name: "See all 9" })).toHaveAttribute("href", `/gallery?plant=${pid}`);
  });
});
