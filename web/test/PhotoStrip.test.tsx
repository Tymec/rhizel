import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { PhotoStrip } from "../src/components/photos/PhotoStrip";
import type { StripPhoto } from "../src/components/photos/PhotoViewerSheet";
import { BATCH_ID, photos } from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

const strip = (list: StripPhoto[] | undefined, props: Record<string, unknown> = {}) => {
  mockApi({});
  return renderAt(
    <PhotoStrip
      photos={list}
      ownerName="Habanada"
      gallery={`batch=${BATCH_ID}`}
      add={{ ownerType: "batch", ownerId: BATCH_ID }}
      {...props}
    />,
    { path: "/", url: "/" },
  );
};
const some = (n: number, over: Record<string, unknown> = {}) => photos(n, over);

describe("PhotoStrip", () => {
  afterEach(() => setWide(false));

  it("shows every photo of a short list, with the count and no See all", () => {
    strip(some(3));
    const section = screen.getByRole("region", { name: "Photos" });
    expect(within(section).getAllByRole("button", { name: /^Photo \d$/ })).toHaveLength(3);
    expect(within(section).getByText("3")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /See all/ })).toBeNull();
  });

  it("shows the newest 8 and a link to the Gallery above that", () => {
    strip(some(14));
    expect(screen.getAllByRole("button", { name: /^Photo \d+$/ }).filter((b) => b.querySelector("img"))).toHaveLength(
      8,
    );
    expect(screen.getByRole("link", { name: "See all 14" })).toHaveAttribute("href", `/gallery?batch=${BATCH_ID}`);
  });

  it("counts in the heading only while See all does not", () => {
    strip(some(14));
    const heading = screen.getByRole("heading", { level: 2, name: "Photos" });
    expect(heading).toHaveTextContent(/^Photos$/);
  });

  it("still counts at exactly 8, where See all does not show", () => {
    strip(some(8));
    expect(screen.getByRole("heading", { level: 2, name: /^Photos\s*8$/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /See all/ })).toBeNull();
  });

  it("says so when there are none", () => {
    strip([]);
    expect(screen.getByText("No photos yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Photo" })).toBeInTheDocument();
  });

  it("keeps its heading and Photo while the photos load", () => {
    strip(undefined);
    const section = screen.getByRole("region", { name: "Photos" });
    expect(within(section).getByRole("status", { name: "Loading…" })).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Photo" })).toBeInTheDocument();
    expect(within(section).queryByText("No photos yet")).toBeNull();
  });

  it("says so when the photos can't load, and still offers Photo", () => {
    strip(undefined, { error: new Error("boom") });
    const section = screen.getByRole("region", { name: "Photos" });
    expect(within(section).getByRole("alert")).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Photo" })).toBeInTheDocument();
  });

  it("renders nothing while loading if it hides when empty", () => {
    strip(undefined, { hideWhenEmpty: true, add: undefined });
    expect(screen.queryByRole("region", { name: "Photos" })).toBeNull();
  });

  it("hides itself when empty if asked", () => {
    strip([], { hideWhenEmpty: true, add: undefined });
    expect(screen.queryByRole("region", { name: "Photos" })).toBeNull();
  });

  it("has no Photo link without add", () => {
    strip(some(2), { add: undefined });
    expect(screen.queryByRole("button", { name: "Photo" })).toBeNull();
  });

  it("opens the add sheet from Photo", async () => {
    strip(some(2));
    await userEvent.click(screen.getByRole("button", { name: "Photo" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Habanada");
  });

  it("opens a tapped photo in the viewer, with where a moved one came from", async () => {
    strip(some(2, { moved_from: "Dragon fruit 1" }));
    await userEvent.click(screen.getByRole("button", { name: "Photo 1" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Photo")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Caption")).toHaveValue("Photo 1");
    expect(within(dialog).getByText("From Dragon fruit 1")).toBeInTheDocument();
  });

  it("opens the viewer on the photo on a phone, so the keyboard stays down", async () => {
    strip(some(2));
    await userEvent.click(screen.getByRole("button", { name: "Photo 1" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("img", { name: "Photo 1" })).toHaveFocus();
  });

  it("opens the viewer on the caption on a wide screen", async () => {
    setWide(true);
    strip(some(2));
    await userEvent.click(screen.getByRole("button", { name: "Photo 1" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Caption")).toHaveFocus();
  });
});
