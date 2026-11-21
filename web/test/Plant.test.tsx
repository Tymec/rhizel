import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { History } from "../src/pages/History";
import { Plant } from "../src/pages/Plant";
import { strings } from "../src/strings";
import { plant, ROOM, species, system, SYS_ID, vessel, VESSEL_ID } from "./fixtures";
import { mockApi, renderAt } from "./render";

afterEach(() => vi.unstubAllGlobals());

const P = plant();
const pid = P.id;
const journal = (i: number) => ({ id: `journal:j${i}`, time: `2026-11-0${i}T10:00:00Z`, kind: "journal", data: { journal_id: `j${i}`, text: `Note ${i}` } });
const harvests = { harvests: [], stats: { harvests: 0, total_count: 0, total_weight_g: 0, best_g: null, worst_g: null, average_g: null, per_week: [], biggest_fruit_g: null, smallest_fruit_g: null, average_fruit_g: null } };

function api(extra: Record<string, unknown> = {}, p = P) {
  return mockApi({
    [`GET /api/plants/${pid}`]: p,
    "GET /api/species": species,
    [`GET /api/species/${p.species.id}`]: species[0],
    [`GET /api/systems/${SYS_ID}`]: system(),
    "GET /api/systems": [system()],
    "GET /api/locations": [ROOM],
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
  it("shows the last five history entries and links to all", async () => {
    api();
    open();
    const history = await screen.findByRole("region", { name: strings.plant.history });
    await waitFor(() => expect(within(history).getAllByRole("button", { name: /Note \d/ })).toHaveLength(5));
    expect(within(history).getByRole("link", { name: strings.plant.seeAll(7) })).toHaveAttribute("href", `/plants/${pid}/history`);
  });

  it("double tap saves once", async () => {
    const user = userEvent.setup();
    const calls = api({ [`POST /api/plants/${pid}/harvests`]: { id: "h1", record: false } });
    open();
    await user.click(await screen.findByRole("button", { name: /Harvest/ }));
    const save = screen.getByRole("button", { name: strings.harvest.save });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
  });

  it("undo deletes the harvest", async () => {
    const user = userEvent.setup();
    const calls = api({ [`POST /api/plants/${pid}/harvests`]: { id: "h1", record: false }, [`DELETE /api/plants/${pid}/harvests/h1`]: undefined });
    open();
    await user.click(await screen.findByRole("button", { name: /Harvest/ }));
    await user.click(screen.getByRole("button", { name: strings.harvest.save }));
    await user.click(await screen.findByRole("button", { name: strings.actions.undo }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === `/api/plants/${pid}/harvests/h1`)).toBe(true));
  });

  it("offers to archive the emptied vessel after a move", async () => {
    const user = userEvent.setup();
    const calls = api({
      [`POST /api/plants/${pid}/move`]: { plant: P, emptied_vessel: { id: VESSEL_ID, name: "Cube tray" } },
      [`PATCH /api/vessels/${VESSEL_ID}`]: vessel({ status: "archived" }),
    });
    open();
    await user.click(await screen.findByRole("button", { name: /Move/ }));
    await user.click(screen.getByRole("button", { name: strings.plant.moveSave }));
    await user.click(await screen.findByRole("button", { name: strings.plant.archive }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "archived" }));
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

describe("History", () => {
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
    await user.click(screen.getByRole("button", { name: strings.history.delete }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Note 2/ })).toBeNull());
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
    expect(screen.getByText("November 2026")).toBeInTheDocument();
  });
});
