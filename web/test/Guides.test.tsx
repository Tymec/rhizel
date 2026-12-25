import { GUIDE_MESSAGES } from "@rhizel/shared";
import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { guideKey } from "../src/api/guideQueries";
import GuideDoc from "../src/components/guides/GuideDoc";
import { GuidesRow } from "../src/components/guides/GuidesRow";
import { reportReachable, reportUnreachable } from "../src/offline/online";
import { Guide } from "../src/pages/Guide";
import { GuideEdit } from "../src/pages/GuideEdit";
import { Guides } from "../src/pages/Guides";
import { httpError, mockApi, renderAt } from "./render";

const room = { type: "location", id: "r1", name: "Kitchen" };
const item = (id: string, title: string, covers = room) => ({
  id,
  title,
  covers,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-02T00:00:00.000Z",
  changed_by: { type: "user", label: "me" },
});
const view = (over: object = {}) => ({ ...item("g1", "Watering"), body: "Water well.", photos: [], ...over });
const lists = {
  "GET /api/plants": [],
  "GET /api/species": [],
  "GET /api/locations": [{ id: "r1", name: "Kitchen" }],
  "GET /api/areas": [],
  "GET /api/systems": [],
  "GET /api/vessels": [],
  "GET /api/equipment": [],
  "GET /api/nodes": [],
  "GET /api/gallery": { photos: [], next_cursor: null },
};
const row = () => renderAt(<GuidesRow type="location" id="r1" name="Kitchen" />, { path: "/", url: "/" });

describe("the Guides row on a thing's page", () => {
  it("is not there when nothing reaches the thing", async () => {
    const calls = mockApi({ "GET /api/guides": [] });
    row();
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(screen.queryByText("Guides")).not.toBeInTheDocument();
  });

  it("opens the only guide straight away", async () => {
    mockApi({ "GET /api/guides": [item("g1", "Watering")] });
    row();
    expect(await screen.findByRole("link", { name: /Guides.*Watering/ })).toHaveAttribute("href", "/guides/g1");
  });

  it("lists several in a sheet, with writing one at the end", async () => {
    mockApi({ "GET /api/guides": [item("g1", "Watering"), item("g2", "Feeding")] });
    row();
    await userEvent.click(await screen.findByRole("button", { name: /Watering.*and 1 more/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("link", { name: /Feeding/ })).toHaveAttribute("href", "/guides/g2");
    expect(within(sheet).getByRole("link", { name: "Write a guide for Kitchen" })).toHaveAttribute(
      "href",
      "/guides/new?type=location&id=r1",
    );
  });
});

describe("a guide's text", () => {
  const doc = (body: string) => renderAt(<GuideDoc body={body} photos={[]} name="Watering" />, { path: "/", url: "/" });

  it("keeps HTML and script links inert, and fetches no outside picture", () => {
    const { container } = doc(
      '<img src=x onerror="alert(1)">\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1)) [good](https://example.org)\n\n![far](https://example.org/a.png)\n\nIf stuck → [x](javascript:alert(2))',
    );
    expect(container.querySelector("img, script")).toBeNull();
    expect(container.querySelectorAll('a[href^="javascript"]')).toHaveLength(0);
    expect(screen.getByRole("link", { name: "good" })).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("Only your own photos are shown here.")).toBeInTheDocument();
  });

  it("says when a photo is gone", () => {
    doc("![leaf](photo:11111111-1111-4111-8111-111111111111)");
    expect(screen.getByText("This photo is no longer here.")).toBeInTheDocument();
  });

  it("sets If lines apart", () => {
    const { container } = doc("If it droops → water it.");
    expect(container.querySelector(".guide-ifs b")).toHaveTextContent("If it droops");
  });
});

describe("the guide page", () => {
  const page = () => renderAt(<Guide />, { path: "/guides/:id", url: "/guides/g1" });

  it("says what it covers and who changed it", async () => {
    mockApi({ "GET /api/guides/g1": view({ changed_by: { type: "api_key", label: "key" } }) });
    page();
    expect(await screen.findByText(/For Kitchen · changed .* by your assistant/)).toBeInTheDocument();
  });

  it("offers to point it elsewhere when the thing is gone, and deletes after asking", async () => {
    const calls = mockApi({
      "GET /api/guides/g1": view({ covers: { ...room, name: null } }),
      "DELETE /api/guides/g1": { deleted: true },
    });
    const { router } = page();
    expect(await screen.findByRole("link", { name: "Point it at something else" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete guide" }));
    expect(screen.getByText(/photos taken for it are deleted/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/guides"));
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
  });
});

describe("writing a guide", () => {
  const writeNew = () => renderAt(<GuideEdit />, { path: "/guides/new", url: "/guides/new?type=location&id=r1" });
  const writeOld = () => renderAt(<GuideEdit />, { path: "/guides/:id/edit", url: "/guides/g1/edit" });
  const title = () => screen.findByRole("textbox", { name: /Title/ });
  const text = () => screen.getByRole("textbox", { name: "Text" });
  const save = () => screen.getByRole("button", { name: "Save" });

  it("saves quietly before a new photo, once, and stays on the page", async () => {
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const made = view({ title: "Repotting", body: "Keep this" });
    const calls = mockApi({
      ...lists,
      "POST /api/guides": async () => {
        await gate;
        return made;
      },
      "POST /api/photos": { id: "ph1", caption: null, url: "/p", thumb_url: "/t", taken_at: made.updated_at },
      "PATCH /api/guides/g1": view({ title: "Repotting", body: "x" }),
    });
    const { router } = writeNew();
    await userEvent.type(await title(), "Repotting");
    await userEvent.type(text(), "Keep this");
    await userEvent.click(screen.getByRole("button", { name: "Photo" }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.upload(
      within(sheet).getByLabelText("Choose from gallery"),
      new File(["x"], "a.jpg", { type: "image/jpeg" }),
    );
    const upload = within(sheet).getByRole("button", { name: "Add" });
    fireEvent.click(upload);
    fireEvent.click(upload);
    release();
    await waitFor(() => expect(text()).toHaveValue("Keep this\n\n![](photo:ph1)\n"));
    expect(calls.filter((c) => c.method === "POST" && c.path === "/api/guides")).toHaveLength(1);
    expect(router.state.location.pathname).toBe("/guides/new");
    // The sheet has closed: writing goes on after the photo's line, not on the Photo button.
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(text()).toHaveFocus();
    expect((text() as HTMLTextAreaElement).selectionStart).toBe("Keep this\n\n![](photo:ph1)\n".length);
  });

  it("fills in the thing it was asked for once its list is there", async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    mockApi({
      ...lists,
      "GET /api/locations": async () => {
        await gate;
        return [{ id: "r1", name: "Kitchen" }];
      },
    });
    writeNew();
    await new Promise((r) => setTimeout(r, 50));
    release();
    expect(await screen.findByRole("button", { name: /Covers.*Kitchen/ })).toBeInTheDocument();
  });

  it("says so when what was asked for can't be loaded", async () => {
    mockApi({ ...lists, "GET /api/locations": httpError(500, "boom", "internal") });
    writeNew();
    expect(await screen.findByText(/didn't load/)).toBeInTheDocument();
  });

  it("says in the picker that a list didn't load, and still offers the rest", async () => {
    mockApi({ ...lists, "GET /api/equipment": httpError(500, "boom", "internal") });
    renderAt(<GuideEdit />, { path: "/guides/new", url: "/guides/new" });
    await userEvent.click(await screen.findByRole("button", { name: /Covers/ }));
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(/didn't load/);
    expect(within(sheet).getByRole("button", { name: "Kitchen" })).toBeInTheDocument();
  });

  it("makes one guide when Save is tapped twice", async () => {
    const calls = mockApi({ ...lists, "POST /api/guides": view({ title: "Repotting", body: "" }) });
    const { router } = writeNew();
    await userEvent.type(await title(), "Repotting");
    await waitFor(() => expect(save()).toBeEnabled());
    const button = save();
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(router.state.location.pathname).toBe("/guides/g1"));
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("keeps your text on a clash and overwrites only when told to", async () => {
    let tries = 0;
    const calls = mockApi({
      ...lists,
      "GET /api/guides/g1": () => (tries ? view({ body: "Theirs", updated_at: "2026-01-03T00:00:00.000Z" }) : view()),
      "PATCH /api/guides/g1": () => (tries++ ? view({ body: "Mine" }) : httpError(409, GUIDE_MESSAGES.changed)),
    });
    const { router } = writeOld();
    await userEvent.clear(await screen.findByRole("textbox", { name: "Text" }));
    await userEvent.type(text(), "Mine");
    await userEvent.click(save());
    expect(await screen.findByRole("button", { name: "Save mine over it" })).toBeInTheDocument();
    expect(text()).toHaveValue("Mine");
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Save mine over it" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/guides/g1"));
    expect(calls.filter((c) => c.method === "PATCH")[1]!.body).toEqual({
      body: "Mine",
      expected_updated_at: "2026-01-03T00:00:00.000Z",
    });
  });

  it("takes over what someone else changed when mine is saved over it, in one save", async () => {
    let theirs = false;
    const calls = mockApi({
      ...lists,
      "GET /api/guides/g1": () =>
        theirs ? view({ title: "Their title", updated_at: "2026-01-03T00:00:00.000Z" }) : view(),
      "PATCH /api/guides/g1": () => {
        if (theirs) return view({ title: "Their title", body: "Mine", updated_at: "2026-01-04T00:00:00.000Z" });
        theirs = true;
        return httpError(409, GUIDE_MESSAGES.changed);
      },
    });
    const { router } = writeOld();
    await userEvent.clear(await screen.findByRole("textbox", { name: "Text" }));
    await userEvent.type(text(), "Mine");
    await userEvent.click(save());
    await userEvent.click(await screen.findByRole("button", { name: "Save mine over it" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/guides/g1"));
    const patches = calls.filter((c) => c.method === "PATCH");
    expect(patches).toHaveLength(2);
    expect(patches[1]!.body).toEqual({ body: "Mine", expected_updated_at: "2026-01-03T00:00:00.000Z" });
  });

  it("keeps what was typed offline when the connection is back", async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    mockApi({
      ...lists,
      "GET /api/guides/g1": async () => {
        await gate;
        return view();
      },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(guideKey("g1"), view());
    act(() => reportUnreachable());
    renderAt(<GuideEdit />, { path: "/guides/:id/edit", url: "/guides/g1/edit", client });
    await userEvent.type(await screen.findByRole("textbox", { name: "Text" }), " And feed.");
    act(() => reportReachable());
    expect(text()).toHaveValue("Water well. And feed.");
    release();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(text()).toHaveValue("Water well. And feed.");
  });

  it("offers to keep the text as a new guide when the guide was deleted meanwhile", async () => {
    const calls = mockApi({
      ...lists,
      "GET /api/guides/g1": view(),
      "PATCH /api/guides/g1": httpError(404, GUIDE_MESSAGES.gone, "not_found"),
      "POST /api/guides": view({ id: "g2", body: "Water well.!" }),
    });
    const { router } = writeOld();
    await userEvent.type(await screen.findByRole("textbox", { name: "Text" }), "!");
    await userEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent(/Save again/);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/guides/g2"));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ title: "Watering", body: "Water well.!" });
  });

  it("asks before unsaved text is thrown away", async () => {
    mockApi({ ...lists, "GET /api/guides/g1": view() });
    const { router } = writeOld();
    await userEvent.type(await screen.findByRole("textbox", { name: "Text" }), "more");
    void router.navigate("/elsewhere");
    await userEvent.click(await screen.findByRole("button", { name: "Leave" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/elsewhere"));
  });
});

describe("the Guides list", () => {
  it("counts, and searches inside the text", async () => {
    mockApi({
      "GET /api/guides": (_: unknown, url: URL) =>
        url.searchParams.get("q") === "soil"
          ? [item("g2", "Feeding")]
          : [item("g1", "Watering"), item("g2", "Feeding")],
    });
    renderAt(<Guides />, { path: "/guides", url: "/guides" });
    expect(await screen.findByText("2 guides")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search guides" }), "soil");
    await waitFor(() => expect(screen.queryByRole("link", { name: /Watering/ })).not.toBeInTheDocument());
    expect(screen.getByRole("link", { name: /Feeding/ })).toBeInTheDocument();
  });

  it("shows a failed search as failed, and clears back to the list", async () => {
    mockApi({
      "GET /api/guides": (_: unknown, url: URL) =>
        url.searchParams.get("q") ? httpError(500, "boom", "internal") : [item("g1", "Watering")],
    });
    renderAt(<Guides />, { path: "/guides", url: "/guides" });
    await userEvent.type(await screen.findByRole("searchbox"), "x");
    expect(await screen.findByRole("alert")).toHaveTextContent(/didn't load/);
    expect(screen.queryByRole("link", { name: /Watering/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("link", { name: /Watering/ })).toBeInTheDocument();
  });

  it("starts empty with one sentence", async () => {
    mockApi({ "GET /api/guides": [] });
    renderAt(<Guides />, { path: "/guides", url: "/guides" });
    expect(await screen.findByText(/No guides yet/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "New guide" })).not.toHaveLength(0);
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });
});
