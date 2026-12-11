import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Gallery } from "../src/pages/Gallery";
import { BATCH_ID, galleryOwners, galleryPage, galleryPhoto } from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

const SETTINGS = { timezone: "Europe/Warsaw", digest_time: "08:00", quiet_hours: null, escalate_after_days: 3 };
const owner = (over: Record<string, unknown>) => ({
  type: "batch",
  id: BATCH_ID,
  name: "Habanada",
  count: 14,
  newest_at: "2026-12-04T10:00:00.000Z",
  thumb_url: "/api/photos/x/thumb",
  active: true,
  ...over,
});
const OWNERS = galleryOwners({
  total: 16,
  kinds: { plant: 2, batch: 14, system: 0, vessel: 0 },
  owners: [
    owner({}),
    owner({ type: "plant", id: "pppppppp-pppp-4ppp-8ppp-ppppppppppp1", name: "Basil", count: 2, active: false }),
  ],
});

const open = (url: string, owners: unknown = OWNERS) => {
  const seen: URLSearchParams[] = [];
  mockApi({
    "GET /api/settings": SETTINGS,
    "GET /api/gallery": (_b: unknown, u: URL) => {
      seen.push(u.searchParams);
      const one = u.searchParams.get("batch");
      return galleryPage({
        total: 16,
        photos: [galleryPhoto()],
        filter_owner: one ? { type: "batch", id: one, name: "Habanada" } : null,
      });
    },
    "GET /api/gallery/owners": owners,
  });
  return { seen, ...renderAt(<Gallery />, { path: "/gallery", url }) };
};

describe("Gallery picker", () => {
  afterEach(() => setWide(false));

  it("opens on All with the hint and one row for everything", async () => {
    open("/gallery");
    await userEvent.click(await screen.findByRole("button", { name: /All photos/ }));
    const dialog = await screen.findByRole("dialog", { name: "Show photos of" });
    expect(within(dialog).getByText(/Every photo of your plants/)).toBeInTheDocument();
    expect(await within(dialog).findByRole("button", { name: /All photos\s*16/ })).toBeInTheDocument();
  });

  it("lists the things of a kind, and picking one filters to it", async () => {
    const { seen, router } = open("/gallery");
    await userEvent.click(await screen.findByRole("button", { name: /All photos/ }));
    const dialog = await screen.findByRole("dialog", { name: "Show photos of" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Batches" }));
    expect(await within(dialog).findByRole("button", { name: /All seed batches\s*14/ })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: /Habanada/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(router.state.location.search).toBe(`?batch=${BATCH_ID}`);
    await waitFor(() => expect(seen.at(-1)?.get("batch")).toBe(BATCH_ID));
  });

  it("picks a whole kind", async () => {
    const { router } = open("/gallery");
    await userEvent.click(await screen.findByRole("button", { name: /All photos/ }));
    const dialog = await screen.findByRole("dialog", { name: "Show photos of" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Batches" }));
    await userEvent.click(await within(dialog).findByRole("button", { name: /All seed batches/ }));
    await waitFor(() => expect(router.state.location.search).toBe("?kind=batch"));
    expect(await screen.findByRole("button", { name: "Seed batches" })).toBeInTheDocument();
  });

  it("says when a thing has ended", async () => {
    open("/gallery");
    await userEvent.click(await screen.findByRole("button", { name: /All photos/ }));
    const dialog = await screen.findByRole("dialog", { name: "Show photos of" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Plants" }));
    expect(await within(dialog).findByText(/^Ended · last photo /)).toBeInTheDocument();
  });

  it("opens from the chip's name on the segment of the filter, marking the current row", async () => {
    open(`/gallery?batch=${BATCH_ID}`);
    await userEvent.click(await screen.findByRole("button", { name: /Seed batch\s*Habanada/ }));
    const dialog = await screen.findByRole("dialog", { name: "Show photos of" });
    const row = await within(dialog).findByRole("button", { name: /Habanada/ });
    expect(row).toHaveAttribute("aria-current", "true");
  });

  it("searches when a kind has many things", async () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      owner({ id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(i).padStart(12, "0")}`, name: `Batch ${i}`, count: 1 }),
    );
    open("/gallery", galleryOwners({ total: 9, kinds: { plant: 0, batch: 9, system: 0, vessel: 0 }, owners: many }));
    await userEvent.click(await screen.findByRole("button", { name: /All photos/ }));
    const dialog = await screen.findByRole("dialog", { name: "Show photos of" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Batches" }));
    await userEvent.type(await within(dialog).findByLabelText("Search"), "batch 3");
    expect(within(dialog).getByRole("button", { name: /Batch 3/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Batch 4/ })).toBeNull();
  });

  /** Opens the picker a second time, when the list is already there as the sheet opens. */
  const reopenOnManyBatches = async () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      owner({ id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(i).padStart(12, "0")}`, name: `Batch ${i}`, count: 1 }),
    );
    open(
      "/gallery?kind=batch",
      galleryOwners({ total: 9, kinds: { plant: 0, batch: 9, system: 0, vessel: 0 }, owners: many }),
    );
    const chip = await screen.findByRole("button", { name: "Seed batches" });
    await userEvent.click(chip);
    await within(await screen.findByRole("dialog", { name: "Show photos of" })).findByLabelText("Search");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(chip);
    return within(await screen.findByRole("dialog", { name: "Show photos of" })).getByLabelText("Search");
  };

  it("opens without the search field focused on a phone, so the keyboard stays down", async () => {
    expect(await reopenOnManyBatches()).not.toHaveFocus();
  });

  it("opens on the search field on a wide screen", async () => {
    setWide(true);
    expect(await reopenOnManyBatches()).toHaveFocus();
  });
});
