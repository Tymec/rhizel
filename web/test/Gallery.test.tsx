import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Gallery } from "../src/pages/Gallery";
import { BATCH_ID, galleryPage, galleryPhoto, photos } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

const SETTINGS = { timezone: "Europe/Warsaw", digest_time: "08:00", quiet_hours: null, escalate_after_days: 3 };
const HABANADA = { type: "batch", id: BATCH_ID, name: "Habanada" };
/** 14 photos: 9 in December, 5 in November, newest first. */
const fourteen = photos(14).map((p, i) =>
  galleryPhoto({
    ...p,
    taken_at:
      i < 9
        ? `2026-12-${String(10 - i).padStart(2, "0")}T10:00:00.000Z`
        : `2026-11-${String(30 - (i - 9))}T10:00:00.000Z`,
  }),
);
const page = (over: Record<string, unknown> = {}) =>
  galleryPage({
    photos: fourteen,
    total: 14,
    months: { "2026-12": 9, "2026-11": 5 },
    filter_owner: HABANADA,
    ...over,
  });

const open = (url: string, gallery: unknown) => {
  /** The query string of every Gallery request. */
  const seen: URLSearchParams[] = [];
  const calls = mockApi({
    "GET /api/settings": SETTINGS,
    "GET /api/gallery": (body: unknown, u: URL) => {
      seen.push(u.searchParams);
      return typeof gallery === "function" ? (gallery as (b: unknown, u: URL) => unknown)(body, u) : gallery;
    },
    "GET /api/gallery/owners": { total: 0, kinds: { plant: 0, batch: 0, system: 0, vessel: 0 }, owners: [] },
  });
  const view = renderAt(<Gallery />, { path: "/gallery", url });
  return { calls, seen, ...view };
};

describe("Gallery", () => {
  it("shows one thing's photos by month, with the filter chip and a way back", async () => {
    const { seen } = open(`/gallery?batch=${BATCH_ID}`, page());
    expect(await screen.findByRole("heading", { name: "December 2026 · 9" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "November 2026 · 5" })).toBeInTheDocument();
    expect(screen.getByText("14 photos")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Seed batch\s*Habanada/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Habanada/ })).toHaveAttribute("href", `/batches/${BATCH_ID}`);
    expect(seen[0]?.get("batch")).toBe(BATCH_ID);
    expect(seen[0]?.get("limit")).toBe("60");
  });

  it("drops the filter with the cross", async () => {
    const { seen, router } = open(`/gallery?batch=${BATCH_ID}`, (_b: unknown, url: URL) =>
      url.searchParams.get("batch") ? page() : galleryPage({ total: 1 }),
    );
    await screen.findByRole("heading", { name: "December 2026 · 9" });
    await userEvent.click(screen.getByRole("button", { name: "Show all photos" }));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(await screen.findByRole("button", { name: /All photos/ })).toBeInTheDocument();
    expect(seen.at(-1)?.get("batch")).toBeNull();
  });

  it("opens a tile in the viewer, with a link to its owner", async () => {
    open(`/gallery?batch=${BATCH_ID}`, page());
    const month = await screen.findByRole("region", { name: "December 2026" });
    await userEvent.click(within(month).getByRole("button", { name: "Photo 1" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("link", { name: /Open Habanada/ })).toHaveAttribute("href", `/batches/${BATCH_ID}`);
  });

  it("loads older photos a page at a time", async () => {
    const { seen } = open(`/gallery?batch=${BATCH_ID}`, (_b: unknown, url: URL) =>
      url.searchParams.get("before")
        ? page({ photos: [galleryPhoto({ taken_at: "2026-10-01T10:00:00.000Z" })], next: null })
        : page({ next: "cursor-1" }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Show older" }));
    await waitFor(() => expect(seen.at(-1)?.get("before")).toBe("cursor-1"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Show older" })).toBeNull());
  });

  it("says so when the thing has no photos", async () => {
    open(`/gallery?batch=${BATCH_ID}`, galleryPage({ photos: [], total: 0, months: {}, filter_owner: HABANADA }));
    expect(await screen.findByText("No photos of Habanada yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Show all photos" }).length).toBeGreaterThan(0);
  });

  it("says so when there are no photos at all, with no filter control", async () => {
    open("/gallery", galleryPage({ photos: [], total: 0, months: {} }));
    expect(await screen.findByText(/No photos yet\. Add one from/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /All photos/ })).toBeNull();
    expect(screen.getByText("No photos")).toBeInTheDocument();
    expect(document.querySelector(".gallery-filter")).toBeNull();
  });

  it("shows a kind as a chip", async () => {
    open("/gallery?kind=plant", page({ filter_owner: null }));
    expect(await screen.findByRole("button", { name: "Plants" })).toBeInTheDocument();
  });

  it("shows the error and a way out when the thing is gone", async () => {
    open(`/gallery?batch=${BATCH_ID}`, () => httpError(404, "No such seed batch", "not_found"));
    expect(await screen.findByRole("alert")).toHaveTextContent("This no longer exists.");
    expect(screen.getByRole("button", { name: "Show all photos" })).toBeInTheDocument();
    expect(document.querySelector(".gallery-filter")).toBeNull();
  });

  it("keeps the photos on screen while another filter loads, without the old chip", async () => {
    let answer: (page: unknown) => void = () => {};
    open(`/gallery?batch=${BATCH_ID}`, (_b: unknown, url: URL) =>
      url.searchParams.get("batch") ? page() : new Promise((resolve) => (answer = resolve)),
    );
    await screen.findByRole("heading", { name: "December 2026 · 9" });
    await userEvent.click(screen.getByRole("button", { name: "Show all photos" }));
    expect(screen.getByRole("heading", { name: "December 2026 · 9" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Habanada/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Habanada" })).toBeNull();
    expect(screen.getByRole("button", { name: /All photos/ })).toBeInTheDocument();
    answer(galleryPage({ total: 1 }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "December 2026 · 9" })).toBeNull());
    expect(screen.getByText("1 photo")).toBeInTheDocument();
  });

  it("goes back to Settings on the phone when nothing is filtered", async () => {
    open("/gallery", galleryPage());
    expect(await screen.findByRole("link", { name: /Settings/ })).toHaveAttribute("href", "/settings");
  });
});
