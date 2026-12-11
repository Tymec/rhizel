import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { filterFromParams, filterToSearch, useGallery } from "../src/api/galleryQueries";
import { useDeletePhoto } from "../src/api/plantQueries";
import { useBatchPhotos } from "../src/api/propagationQueries";
import { BATCH_ID, galleryPage, PHOTO_ID, photos } from "./fixtures";
import { mockApi, renderAt } from "./render";

function Probe() {
  const batchPhotos = useBatchPhotos(BATCH_ID);
  const gallery = useGallery({ batch: BATCH_ID });
  const all = useGallery({});
  const del = useDeletePhoto();
  return (
    <>
      <p>{batchPhotos.data ? `batch photos ${batchPhotos.data.length}` : ""}</p>
      <p>{gallery.data ? `pages ${gallery.data.pages.length}` : ""}</p>
      <p>{all.data ? "all loaded" : ""}</p>
      <button type="button" onClick={() => void gallery.fetchNextPage()}>
        More
      </button>
      <button type="button" onClick={() => del.mutate(PHOTO_ID)}>
        Delete
      </button>
    </>
  );
}

describe("filterFromParams", () => {
  const p = (s: string) => new URLSearchParams(s);
  it("reads one thing, or a kind, or nothing", () => {
    expect(filterFromParams(p(`batch=${BATCH_ID}`))).toEqual({ batch: BATCH_ID });
    expect(filterFromParams(p("kind=plant"))).toEqual({ kind: "plant" });
    expect(filterFromParams(p("kind=bogus"))).toEqual({});
    expect(filterFromParams(p(`batch=${BATCH_ID}&kind=plant`))).toEqual({ batch: BATCH_ID });
    expect(filterFromParams(p("plant=not-a-uuid"))).toEqual({});
    expect(filterFromParams(p(""))).toEqual({});
  });

  it("writes it back", () => {
    expect(filterToSearch({ batch: BATCH_ID })).toBe(`batch=${BATCH_ID}`);
    expect(filterToSearch({ kind: "plant" })).toBe("kind=plant");
    expect(filterToSearch({})).toBe("");
  });
});

describe("gallery queries", () => {
  it("pages with before, and a deleted photo refetches the batch list and the gallery", async () => {
    let batchCalls = 0;
    let allCalls = 0;
    mockApi({
      "GET /api/photos": () => {
        batchCalls++;
        return photos(2);
      },
      "GET /api/gallery": (_b: unknown, url: URL) => {
        if (!url.searchParams.has("batch")) {
          allCalls++;
          return galleryPage();
        }
        return url.searchParams.has("before") ? galleryPage() : galleryPage({ next: "cursor-1" });
      },
      [`DELETE /api/photos/${PHOTO_ID}`]: undefined,
    });
    renderAt(<Probe />, { path: "/", url: "/" });
    expect(await screen.findByText("batch photos 2")).toBeInTheDocument();
    expect(await screen.findByText("pages 1")).toBeInTheDocument();
    const urls = () => vi.mocked(fetch).mock.calls.map((c) => String(c[0]));
    expect(urls()).toContain(`/api/gallery?batch=${BATCH_ID}&limit=60`);
    expect(urls()).toContain(`/api/photos?owner_type=batch&owner_id=${BATCH_ID}`);
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(await screen.findByText("pages 2")).toBeInTheDocument();
    expect(urls()).toContain(`/api/gallery?batch=${BATCH_ID}&before=cursor-1&limit=60`);
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(batchCalls).toBe(2));
    await vi.waitFor(() => expect(allCalls).toBe(2));
  });
});
