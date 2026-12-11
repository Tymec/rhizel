import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Settings } from "../src/pages/Settings";
import { Shell } from "../src/routes";
import { strings } from "../src/strings";
import { NARROW_WIDE_QUERY, WIDE_QUERY } from "../src/useWide";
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
  it("wide screens get a side nav", async () => {
    setWide(true);
    mockApi({ "GET /api/auth/me": { ok: true } });
    renderAt(<Shell />, { path: "/", url: "/" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(nav).toHaveTextContent(strings.appName);
    // The eight destinations (Costs, Alerts and Safety are wide-only) plus Activity and Gallery at the bottom.
    const links = within(nav).getAllByRole("link");
    expect(links).toHaveLength(10);
    expect(links.map((l) => l.textContent).slice(-2)).toEqual([strings.activity.title, strings.gallery.title]);
    expect(within(nav).getByRole("link", { name: strings.gallery.title })).toHaveAttribute("href", "/gallery");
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
