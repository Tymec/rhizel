import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Settings } from "../src/pages/Settings";
import { Shell } from "../src/routes";
import { strings } from "../src/strings";
import { NARROW_WIDE_QUERY, WIDE_QUERY } from "../src/useWide";
import { alertFixture, ROOM, safetyFixture, settingsFixture } from "./fixtures";
import { setMedia, setWide } from "./media";
import { mockApi, renderAt } from "./render";

afterEach(() => {
  setMedia({});
  localStorage.clear();
});

describe("Shell", () => {
  it("shows a retryable error when the server can't be reached", async () => {
    const fetchMock = vi.fn(async (_input: string) => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    renderAt(<Shell />, { path: "/", url: "/" });
    expect(await screen.findByText(strings.errors.loadNetwork)).toBeVisible();
    const before = fetchMock.mock.calls.length;
    await userEvent.setup().click(screen.getByRole("button", { name: strings.actions.tryAgain }));
    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe("/api/auth/me");
  });
});

describe("Shell loading", () => {
  it("shows a skeleton while signing in", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    renderAt(<Shell />, { path: "/", url: "/" });
    expect(await screen.findByRole("status", { name: strings.loading })).toBeInTheDocument();
  });
});

describe("Shell layout", () => {
  const sideNav = async (extra: Record<string, unknown> = {}) => {
    mockApi({
      "GET /api/auth/me": { ok: true },
      "GET /api/locations": [],
      "GET /api/plants": [],
      "GET /api/tasks": [],
      "GET /api/alerts": [],
      "GET /api/safety": safetyFixture(),
      "GET /api/settings": settingsFixture({ extras: { costs: false } }),
      ...extra,
    });
    const view = renderAt(<Shell />, { path: "/", url: "/" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    return { nav, view };
  };
  const names = (nav: HTMLElement) =>
    within(nav)
      .getAllByRole("link")
      .map((l) => l.textContent?.replace(/\d+$/, ""));

  it("wide screens get a side nav: four places, More, Settings; a fresh install has no Quick log or Search", async () => {
    setWide(true);
    const { nav } = await sideNav();
    expect(nav).toHaveTextContent(strings.appName);
    await waitFor(() =>
      expect(names(nav)).toEqual([
        "Today",
        "Plants",
        "Spaces",
        "Propagate",
        "Activity",
        "Gallery",
        "Guides",
        "Settings",
      ]),
    );
    expect(within(nav).queryByRole("button", { name: strings.today.quickLog })).toBeNull();
    expect(within(nav).queryByRole("button", { name: strings.search.label })).toBeNull();
    expect(within(nav).getByText(strings.more.moreGroup)).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: strings.gallery.title })).toHaveAttribute("href", "/gallery");
  });

  it("with a room, a water system and an alert: Quick log, Search, Alerts above More, Safety inside it", async () => {
    setWide(true);
    const { nav } = await sideNav({
      "GET /api/locations": [ROOM],
      "GET /api/alerts": [alertFixture()],
      "GET /api/safety": safetyFixture({ in_use: true, badge: "ok" }),
    });
    await within(nav).findByRole("button", { name: strings.today.quickLog });
    expect(within(nav).getByRole("button", { name: strings.search.label })).toBeInTheDocument();
    await waitFor(() =>
      expect(names(nav)).toEqual([
        "Today",
        "Plants",
        "Spaces",
        "Propagate",
        "Alerts",
        "Activity",
        "Gallery",
        "Guides",
        "Safety",
        "Settings",
      ]),
    );
    expect(within(nav).getByRole("link", { name: strings.alerts.badge(1) })).toHaveTextContent("1");
  });

  it("a node that moves water keeps Safety above More", async () => {
    setWide(true);
    const { nav } = await sideNav({ "GET /api/safety": safetyFixture({ in_use: true, water_nodes: true }) });
    await waitFor(() =>
      expect(names(nav)).toEqual([
        "Today",
        "Plants",
        "Spaces",
        "Propagate",
        "Safety",
        "Activity",
        "Gallery",
        "Guides",
        "Alerts",
        "Settings",
      ]),
    );
  });

  it("an emergency shows the pulsing dot on the risen Safety row", async () => {
    setWide(true);
    const { nav } = await sideNav({
      "GET /api/safety": safetyFixture({ in_use: true, badge: "danger", emergency: true }),
    });
    const link = await within(nav).findByRole("link", { name: strings.safety.navLabel("danger") });
    expect(link.querySelector(".safety-dot")).not.toBeNull();
    expect(names(nav).indexOf("Safety")).toBeLessThan(names(nav).indexOf("Activity"));
  });

  it("Costs, when enabled, is in the More group", async () => {
    setWide(true);
    const { nav } = await sideNav({ "GET /api/settings": settingsFixture() });
    await waitFor(() => expect(names(nav)).toContain("Costs"));
    expect(names(nav).indexOf("Costs")).toBeGreaterThan(names(nav).indexOf("Gallery"));
  });

  it("collapsed: every link has a title and a divider stands in for the More label", async () => {
    setMedia({ [WIDE_QUERY]: true, [NARROW_WIDE_QUERY]: true });
    const { nav } = await sideNav();
    await waitFor(() => expect(names(nav)).toContain("Gallery"));
    for (const l of within(nav).getAllByRole("link")) expect(l).toHaveAttribute("title");
    expect(nav.querySelector(".side-nav-divider")).not.toBeNull();
    expect(nav.querySelector(".side-nav-group")).toHaveAttribute("aria-hidden", "true");
  });

  it("phone keeps the bottom tab bar", async () => {
    setWide(false);
    mockApi({ "GET /api/auth/me": { ok: true } });
    renderAt(<Shell />, { path: "/", url: "/" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(nav).not.toHaveTextContent(strings.appName);
  });

  it("narrow desktop defaults to a collapsed icon-only rail", async () => {
    setMedia({ [WIDE_QUERY]: true, [NARROW_WIDE_QUERY]: true });
    mockApi({ "GET /api/auth/me": { ok: true } });
    const { container } = renderAt(<Shell />, { path: "/", url: "/" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(container.querySelector(".shell-wide")).toHaveClass("nav-collapsed");
    expect(nav).toHaveClass("side-nav-collapsed");
    const toggle = within(nav).getByRole("button", { name: strings.navActions.expand });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("sidebar toggle persists choice across Shell and Settings", async () => {
    setWide(true);
    mockApi({
      "GET /api/auth/me": { ok: true },
      "GET /api/settings": { timezone: "UTC" },
      "GET /api/about": { version: "0.9.0", commit: null, commits_since: 0, release_check: false, latest: null },
    });
    const { container, unmount } = renderAt(<Shell />, { path: "/", url: "/" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const collapseBtn = within(nav).getByRole("button", { name: strings.navActions.collapse });
    expect(collapseBtn).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(collapseBtn);
    expect(localStorage.getItem("rz-nav-collapsed")).toBe("1");
    expect(container.querySelector(".shell-wide")).toHaveClass("nav-collapsed");
    expect(nav).toHaveClass("side-nav-collapsed");
    expect(within(nav).getByRole("button", { name: strings.navActions.expand })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    unmount();

    const settingsRender = renderAt(<Settings section="general" />, {
      path: "/settings/general",
      url: "/settings/general",
    });
    expect(settingsRender.container.querySelector(".settings-standalone")).toHaveClass("nav-collapsed");
    const side = settingsRender.container.querySelector(".settings-sidebar") as HTMLElement;
    expect(side).toHaveClass("side-nav-collapsed");
    expect(await within(side).findByRole("link", { name: /v0\.9\.0/ })).toBeInTheDocument();
    await userEvent.click(within(side).getByRole("button", { name: strings.navActions.expand }));
    expect(localStorage.getItem("rz-nav-collapsed")).toBe("0");
    expect(settingsRender.container.querySelector(".settings-standalone")).not.toHaveClass("nav-collapsed");
    settingsRender.unmount();

    const shellSettings = renderAt(<Shell />, {
      path: "/settings/general",
      url: "/settings/general",
    });
    const shellSide = await shellSettings.findByRole("navigation", { name: strings.pages.settings });
    const aside = shellSide.closest("aside")!;
    expect(shellSettings.container.querySelector(".shell-wide")).not.toHaveClass("nav-collapsed");
    await userEvent.click(within(aside).getByRole("button", { name: strings.navActions.collapse }));
    expect(shellSettings.container.querySelector(".shell-wide")).toHaveClass("nav-collapsed");
    expect(aside).toHaveClass("side-nav-collapsed");
  });
});
