import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Batch } from "../src/pages/Batch";
import { History } from "../src/pages/History";
import { strings } from "../src/strings";
import { BATCH_ID, batch, plant, species, VESSEL_ID, vessel } from "./fixtures";
import { setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

const notes = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `journal:note-${i}`,
    kind: "journal",
    time: new Date(Date.UTC(2026, 10, 20 - i)).toISOString(),
    data: { text: `Note ${i + 1}`, photos: [] },
  }));

function open(list: unknown, extra: Record<string, unknown> = {}, over: Record<string, unknown> = {}) {
  const calls = mockApi({
    [`GET /api/seed-batches/${BATCH_ID}`]: batch(over),
    [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
    "GET /api/species": species,
    "GET /api/settings": { timezone: "UTC" },
    "GET /api/photos": [],
    [`GET /api/seed-batches/${BATCH_ID}/journal`]: list,
    ...extra,
  });
  renderAt(<Batch />, { path: "/batches/:id", url: `/batches/${BATCH_ID}` });
  return calls;
}
const section = () => screen.findByRole("region", { name: strings.batch.notes });

describe.each([false, true])("Batch notes (wide: %s)", (wide) => {
  it("says so with none, on a done batch too, and adds one", async () => {
    setWide(wide);
    const calls = open([], { [`POST /api/seed-batches/${BATCH_ID}/journal`]: { id: "n1" } }, { status: "done" });
    const s = await section();
    expect(await within(s).findByText(strings.batch.noNotes)).toBeInTheDocument();
    await userEvent.click(within(s).getByRole("button", { name: strings.batch.addNote }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox"), "Damping off");
    await userEvent.click(within(dialog).getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")).toMatchObject({
        path: `/api/seed-batches/${BATCH_ID}/journal`,
        body: { text: "Damping off" },
      }),
    );
  });

  it("shows the newest five and the rest under See all", async () => {
    setWide(wide);
    open(notes(7));
    const s = await section();
    expect(await within(s).findByText("Note 5")).toBeInTheDocument();
    expect(within(s).queryByText("Note 6")).not.toBeInTheDocument();
    await userEvent.click(within(s).getByRole("button", { name: strings.photos.seeAll(7) }));
    expect(within(await screen.findByRole("dialog")).getByText("Note 7")).toBeInTheDocument();
  });

  it("says why when they can't load, and still offers Note", async () => {
    setWide(wide);
    open(() => httpError(500, "boom", "internal"));
    const s = await section();
    expect(await within(s).findByRole("alert")).toBeInTheDocument();
    expect(within(s).getByRole("button", { name: strings.batch.addNote })).toBeInTheDocument();
  });

  it("opens a note and deletes it on the batch", async () => {
    setWide(wide);
    const calls = open(notes(1), { [`DELETE /api/seed-batches/${BATCH_ID}/journal/note-0`]: undefined });
    await userEvent.click(await within(await section()).findByRole("button", { name: /Note 1/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: strings.history.deleteNote }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "DELETE")?.path).toBe(`/api/seed-batches/${BATCH_ID}/journal/note-0`),
    );
  });
});

const PLANT_ID = plant().id;

describe("Graduated row", () => {
  it("counts the batch's notes and goes to the batch", async () => {
    mockApi({
      [`GET /api/plants/${PLANT_ID}`]: plant(),
      [`GET /api/plants/${PLANT_ID}/timeline`]: [
        {
          id: `graduated:${PLANT_ID}`,
          kind: "graduated",
          time: new Date().toISOString(),
          data: { batch_id: BATCH_ID, batch_notes: 3 },
        },
      ],
      "GET /api/settings": { timezone: "UTC" },
    });
    renderAt(<History />, {
      path: "/plants/:id/history",
      url: `/plants/${PLANT_ID}/history`,
      more: [{ path: "/batches/:id", element: <p>the batch</p> }],
    });
    expect(await screen.findByText(strings.timeline.batchNotes(3))).toBeInTheDocument();
    // It leads to notes, so the Notes filter keeps it.
    await userEvent.click(screen.getByRole("button", { name: strings.history.filters.notes }));
    await userEvent.click(screen.getByRole("button", { name: /3 notes on the batch/ }));
    expect(await screen.findByText("the batch")).toBeInTheDocument();
  });
});
