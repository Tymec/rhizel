import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Batch } from "../src/pages/Batch";
import { strings } from "../src/strings";
import { BATCH_ID, batch, photo, photos, species, VESSEL_ID, vessel } from "./fixtures";
import { setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

function open(list: unknown, extra: Record<string, unknown> = {}, over: Record<string, unknown> = {}) {
  const searches: string[] = [];
  const calls = mockApi({
    [`GET /api/seed-batches/${BATCH_ID}`]: batch(over),
    [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
    "GET /api/species": species,
    "GET /api/settings": { timezone: "UTC" },
    "GET /api/photos": (_b: unknown, url: URL) => {
      searches.push(url.search);
      return list;
    },
    ...extra,
  });
  renderAt(<Batch />, { path: "/batches/:id", url: `/batches/${BATCH_ID}` });
  return { calls, searches };
}
const tiles = () => screen.getAllByRole("button", { name: /^Photo \d+$/ });

describe.each([false, true])("Batch photos (wide: %s)", (wide) => {
  it("shows the photos under a Photos heading with the count", async () => {
    setWide(wide);
    const { searches } = open(photos(3));
    const section = await screen.findByRole("region", { name: "Photos" });
    await waitFor(() => expect(within(section).getAllByRole("button", { name: /^Photo \d+$/ })).toHaveLength(3));
    expect(within(section).getByText("3")).toBeInTheDocument();
    expect(searches[0]).toBe(`?owner_type=batch&owner_id=${BATCH_ID}`);
  });

  it("shows the newest 8 and See all for the Gallery", async () => {
    setWide(wide);
    open(photos(14));
    expect(await screen.findByRole("link", { name: "See all 14" })).toHaveAttribute(
      "href",
      `/gallery?batch=${BATCH_ID}`,
    );
    expect(tiles()).toHaveLength(8);
  });

  it("says so with no photos, and has exactly one Photo control, which adds one", async () => {
    setWide(wide);
    open([]);
    expect(await screen.findByText("No photos yet")).toBeInTheDocument();
    const add = screen.getAllByRole("button", { name: "Photo" });
    expect(add).toHaveLength(1);
    await userEvent.click(add[0]!);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("still offers Photo when the photos can't load, and says why", async () => {
    setWide(wide);
    open(() => httpError(500, "boom", "internal"));
    const section = await screen.findByRole("region", { name: "Photos" });
    expect(await within(section).findByRole("alert")).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Photo" })).toBeInTheDocument();
  });

  it("keeps the section and Photo on a done batch", async () => {
    setWide(wide);
    open(photos(1), {}, { status: "done" });
    expect(await screen.findByRole("region", { name: "Photos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Photo" })).toBeInTheDocument();
  });

  it("opens a moved photo with where it came from, changes its caption and deletes it", async () => {
    setWide(wide);
    const [one, two] = photos(2);
    const first = photo({ ...one, moved_from: "Dragon fruit 1" });
    const list = [first, two];
    const { calls } = open(list, {
      [`PATCH /api/photos/${first.id}`]: undefined,
      [`DELETE /api/photos/${first.id}`]: undefined,
    });
    await userEvent.click(await screen.findByRole("button", { name: "Photo 1" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("From Dragon fruit 1")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(strings.photo.caption), "!");
    await userEvent.click(within(dialog).getByRole("button", { name: strings.photo.saveCaption }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")).toMatchObject({
        path: `/api/photos/${first.id}`,
        body: { caption: "Photo 1!" },
      }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Photo 1" }));
    const again = await screen.findByRole("dialog");
    await userEvent.click(within(again).getByRole("button", { name: strings.photo.delete }));
    await userEvent.click(within(again).getByRole("button", { name: strings.photo.confirmDelete }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "DELETE" && c.path === `/api/photos/${first.id}`)).toBe(true),
    );
  });
});
