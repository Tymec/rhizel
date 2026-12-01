import type { Feedback } from "@rhizel/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { FeedbackDetailPage } from "../src/feedback/FeedbackDetail";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

const F = strings.feedback;
const ctx = {
  route: "/plants/p1?tab=care",
  app_version: "0.9.0",
  viewport: { w: 390, h: 844 },
  dpr: 3,
  theme: { resolved: "dark", appearance: "system" },
  user_agent: "Mozilla/5.0 (Test)",
  console: [{ at: "2026-11-26T10:00:00.000Z", level: "error", message: "boom happened" }],
};
const item = (id: string, over: Partial<Feedback> = {}): Feedback => ({
  id,
  category: "broken",
  note: `Note ${id}\nsecond line`,
  status: "open",
  fixed_note: null,
  fixed_at: null,
  created_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  updated_at: new Date().toISOString(),
  context: ctx as Feedback["context"],
  image_url: `/api/feedback/${id}/image`,
  thumb_url: `/api/feedback/${id}/thumb`,
  width: 1170,
  height: 2532,
  ...over,
});
const a = item("a");
const b = item("b", { category: "looks" });
const c = item("c", {
  status: "fixed",
  fixed_note: "Padding fixed",
  fixed_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
});
const base = {
  "GET /api/settings": { timezone: "UTC", developer_mode: true },
  "GET /api/notify": { push: { devices: [] } },
  "GET /api/dev/sims": [],
  "GET /api/nodes": [],
};
const list = (items: Feedback[]) => (_: unknown, url: URL) => {
  const s = url.searchParams.get("status");
  return items.filter((i) => !s || i.status === s);
};

afterEach(() => {
  setWide(false);
});

function section(url = "/settings/developer/feedback") {
  return renderAt(<Settings section="developer" page="feedback" />, {
    path: "/settings/developer/feedback",
    url,
  });
}

describe("feedback list", () => {
  it("shows open items first with counts, and switches to Fixed", async () => {
    mockApi({ ...base, "GET /api/feedback": list([a, b, c]) });
    section();
    expect(await screen.findByRole("button", { name: `${F.open} · 2` })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: `${F.fixed} · 1` })).toBeInTheDocument();
    const row = await screen.findByRole("link", { name: /Note a/ });
    expect(row).toHaveAttribute("href", "/settings/developer/feedback/a?tab=open");
    expect(row).toHaveTextContent("Broken");
    expect(row).toHaveTextContent("/plants/p1");
    expect(row).toHaveTextContent("3 d ago");
    expect(row).not.toHaveTextContent("second line");
    expect(screen.queryByRole("link", { name: /Note c/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: `${F.fixed} · 1` }));
    expect(await screen.findByRole("link", { name: /Note c/ })).toHaveTextContent("fixed 2 d ago");
    expect(screen.getByRole("link", { name: /Note c/ })).toHaveAttribute(
      "href",
      "/settings/developer/feedback/c?tab=fixed",
    );
  });

  it("says so when a tab is empty", async () => {
    mockApi({ ...base, "GET /api/feedback": list([]) });
    section();
    expect(await screen.findByText(F.noneOpen)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: `${F.fixed} · 0` }));
    expect(screen.getByText(F.noneFixed)).toBeInTheDocument();
  });

  it("wide: empty tab renders full-width outside .fb-split", async () => {
    setWide(true);
    mockApi({ ...base, "GET /api/feedback": list([]) });
    const { container } = section();
    expect(await screen.findByText(F.noneOpen)).toBeInTheDocument();
    expect(container.querySelector(".fb-split")).toBeNull();
    const page = container.querySelector(".settings-section") as HTMLElement;
    expect(within(page).getByRole("link", { name: F.back })).toHaveAttribute("href", "/settings/developer");
  });

  it("wide: list and the selected item side by side, selection in ?item=", async () => {
    setWide(true);
    mockApi({
      ...base,
      "GET /api/feedback": list([a, b, c]),
      "GET /api/feedback/a": a,
      "GET /api/feedback/b": b,
    });
    const { router } = section();
    const detail = await screen.findByRole("region", { name: F.title });
    expect(await within(detail).findByText(/Note a/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("link", { name: /Note b/ }));
    expect(router.state.location.search).toBe("?tab=open&item=b");
    expect(await within(detail).findByText(/Note b/)).toBeInTheDocument();
  });

  it("wide: renders .fb-split-scroll inside .fb-split-list.kit-card and toggles scroll cue/fades", async () => {
    setWide(true);
    mockApi({
      ...base,
      "GET /api/feedback": list([a, b, c]),
      "GET /api/feedback/a": a,
    });
    const { container } = section();
    await screen.findByRole("region", { name: F.title });

    const listEl = container.querySelector(".fb-split-list.kit-card") as HTMLElement;
    const scroller = listEl.querySelector(".fb-split-scroll") as HTMLElement;
    expect(listEl).toBeInTheDocument();
    expect(scroller).toBeInTheDocument();
    expect(within(scroller).getByRole("link", { name: /Note a/ })).toBeInTheDocument();
    expect(listEl).not.toHaveAttribute("data-scroll-up");
    expect(listEl).not.toHaveAttribute("data-scroll-down");
    expect(listEl.querySelector(".fb-scroll-cue")).toBeNull();

    let scrollTop = 0;
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, get: () => 500 },
      clientHeight: { configurable: true, get: () => 200 },
      scrollTop: { configurable: true, get: () => scrollTop },
    });

    fireEvent.scroll(scroller);
    expect(listEl).not.toHaveAttribute("data-scroll-up");
    expect(listEl).toHaveAttribute("data-scroll-down", "true");
    expect(listEl.querySelector(".fb-scroll-cue")).toBeInTheDocument();

    scrollTop = 100;
    fireEvent.scroll(scroller);
    expect(listEl).toHaveAttribute("data-scroll-up", "true");
    expect(listEl).toHaveAttribute("data-scroll-down", "true");
    expect(listEl.querySelector(".fb-scroll-cue")).toBeInTheDocument();

    scrollTop = 300;
    fireEvent.scroll(scroller);
    expect(listEl).toHaveAttribute("data-scroll-up", "true");
    expect(listEl).not.toHaveAttribute("data-scroll-down");
    expect(listEl.querySelector(".fb-scroll-cue")).toBeNull();
  });
});

describe("feedback delete and tabs", () => {
  it("delete does not refetch the deleted item or flash an error (phone)", async () => {
    const calls = mockApi({
      ...base,
      "GET /api/feedback/a": a,
      "DELETE /api/feedback/a": undefined,
      "GET /api/feedback": list([b]),
    });
    const { router } = renderAt(<FeedbackDetailPage />, {
      path: "/settings/developer/feedback/:id",
      url: "/settings/developer/feedback/a?tab=open",
    });
    await userEvent.click(await screen.findByRole("button", { name: F.delete }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: F.delete }));
    expect(await screen.findByText("elsewhere")).toBeInTheDocument();
    expect(router.state.location.pathname + router.state.location.search).toBe("/settings/developer/feedback?tab=open");
    expect(calls.filter((x) => x.method === "GET" && x.path === "/api/feedback/a")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("delete does not refetch the deleted item or flash an error (wide, first item)", async () => {
    setWide(true);
    let items = [a, b];
    const calls = mockApi({
      ...base,
      "GET /api/feedback": () => items,
      "GET /api/feedback/a": a,
      "GET /api/feedback/b": b,
      "DELETE /api/feedback/a": () => {
        items = [b];
      },
    });
    section("/settings/developer/feedback?item=a");
    const detail = await screen.findByRole("region", { name: F.title });
    await userEvent.click(await within(detail).findByRole("button", { name: F.delete }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: F.delete }));
    expect(await within(await screen.findByRole("region", { name: F.title })).findByText(/Note b/)).toBeInTheDocument();
    expect(calls.filter((x) => x.method === "GET" && x.path === "/api/feedback/a")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("marking an item fixed on the wide Open tab keeps the Open tab", async () => {
    setWide(true);
    let items = [a, b];
    mockApi({
      ...base,
      "GET /api/feedback": () => items,
      "GET /api/feedback/a": () => items.find((i) => i.id === "a"),
      "GET /api/feedback/b": b,
      "PATCH /api/feedback/a": () => {
        items = [{ ...a, status: "fixed", fixed_note: "Done" }, b];
        return items[0];
      },
    });
    section("/settings/developer/feedback?tab=open&item=a");
    await userEvent.click(await screen.findByRole("button", { name: F.markFixed }));
    await userEvent.type(screen.getByLabelText(F.fixNote), "Done");
    await userEvent.click(screen.getByRole("button", { name: F.save }));
    const detail = screen.getByRole("region", { name: F.title });
    expect(await within(detail).findByText(/Note b/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `${F.open} · 1` })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("feedback tabs in the URL", () => {
  it("wide with ?item=<fixed id> opens the Fixed tab on that item", async () => {
    setWide(true);
    mockApi({ ...base, "GET /api/feedback": list([a, b, c]), "GET /api/feedback/c": c });
    section("/settings/developer/feedback?item=c");
    const detail = await screen.findByRole("region", { name: F.title });
    expect(await within(detail).findByText("Padding fixed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `${F.fixed} · 1` })).toHaveAttribute("aria-pressed", "true");
  });

  it("switching tabs writes ?tab=fixed", async () => {
    mockApi({ ...base, "GET /api/feedback": list([a, c]) });
    const { router } = section();
    await userEvent.click(await screen.findByRole("button", { name: `${F.fixed} · 1` }));
    expect(router.state.location.search).toBe("?tab=fixed");
  });
});

describe("developer feedback summary", () => {
  it("Developer page shows open and fixed counts linking to the Feedback page", async () => {
    mockApi({ ...base, "GET /api/feedback": list([a, b, c]) });
    renderAt(<Settings section="developer" />, { path: "/settings/developer", url: "/settings/developer" });
    expect(await screen.findByText(F.summary(2, 1))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Feedback/ })).toHaveAttribute("href", "/settings/developer/feedback");
    expect(screen.queryByRole("button", { name: `${F.open} · 2` })).toBeNull();
  });
});

function detail(id: string, extra: Record<string, unknown> = {}) {
  const calls = mockApi({ ...base, ...extra });
  renderAt(<FeedbackDetailPage />, {
    path: "/settings/developer/feedback/:id",
    url: `/settings/developer/feedback/${id}`,
  });
  return calls;
}

describe("feedback detail", () => {
  it("lists the details and the console errors", async () => {
    detail("a", { "GET /api/feedback/a": a });
    expect(await screen.findByText(/Note a/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Feedback/ })).toHaveAttribute("href", "/settings/developer/feedback");
    // The screenshot opens enlarged, with a link to the full picture in a new tab.
    await userEvent.click(screen.getByRole("button", { name: "Enlarge the screenshot" }));
    expect(screen.getByRole("link", { name: "Open the screenshot in a new tab" })).toHaveAttribute("href", a.image_url);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    const dl = screen.getByText(F.details).closest("details")!;
    expect(dl).toHaveTextContent("/plants/p1?tab=care");
    expect(dl).toHaveTextContent("0.9.0");
    expect(dl).toHaveTextContent("390 × 844 @ 3×");
    expect(dl).toHaveTextContent("dark (system)");
    expect(dl).toHaveTextContent("Mozilla/5.0 (Test)");
    expect(dl).toHaveTextContent("boom happened");
  });

  it("shows why there's no picture", async () => {
    const noPic = item("n", {
      image_url: null,
      thumb_url: null,
      context: { ...ctx, capture_error: "tainted canvas" } as Feedback["context"],
    });
    detail("n", { "GET /api/feedback/n": noPic });
    expect(await screen.findByText(/Note n/)).toBeInTheDocument();
    const dl = screen.getByText(F.details).closest("details")!;
    expect(within(dl).getByText(F.picture)).toBeInTheDocument();
    expect(dl).toHaveTextContent("tainted canvas");
  });

  it("no Picture row when the capture worked", async () => {
    detail("a", { "GET /api/feedback/a": a });
    expect(await screen.findByText(/Note a/)).toBeInTheDocument();
    expect(within(screen.getByText(F.details).closest("details")!).queryByText(F.picture)).toBeNull();
  });

  it("Mark fixed needs a note, then PATCHes it", async () => {
    const calls = detail("a", {
      "GET /api/feedback/a": a,
      "PATCH /api/feedback/a": { ...a, status: "fixed", fixed_note: "Done" },
    });
    await userEvent.click(await screen.findByRole("button", { name: F.markFixed }));
    const save = screen.getByRole("button", { name: F.save });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText(F.fixNote), "Done");
    await userEvent.click(save);
    await waitFor(() =>
      expect(calls.find((x) => x.method === "PATCH")?.body).toEqual({ status: "fixed", fixed_note: "Done" }),
    );
  });

  it("Reopen PATCHes open; the fixed note shows", async () => {
    const calls = detail("c", {
      "GET /api/feedback/c": c,
      "PATCH /api/feedback/c": { ...c, status: "open" },
    });
    expect(await screen.findByText("Padding fixed")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: F.reopen }));
    await waitFor(() => expect(calls.find((x) => x.method === "PATCH")?.body).toEqual({ status: "open" }));
  });

  it("Delete asks first, then DELETEs and goes back", async () => {
    const calls = detail("a", { "GET /api/feedback/a": a, "DELETE /api/feedback/a": undefined });
    await userEvent.click(await screen.findByRole("button", { name: F.delete }));
    expect(calls.some((x) => x.method === "DELETE")).toBe(false);
    expect(screen.getByText(F.deleteAsk)).toBeInTheDocument();
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: F.delete }));
    await waitFor(() => expect(calls.some((x) => x.method === "DELETE")).toBe(true));
    expect(await screen.findByText("elsewhere")).toBeInTheDocument();
  });
});
