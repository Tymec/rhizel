import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Costs } from "../src/pages/Costs";
import { More } from "../src/pages/More";
import { Safety } from "../src/pages/Safety";
import { strings } from "../src/strings";
import { alertFixture, safetyFixture, settingsFixture } from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

afterEach(() => setWide(false));

const open = (routes: Record<string, unknown> = {}, state?: unknown) => {
  mockApi({
    "GET /api/auth/me": { ok: true },
    "GET /api/safety": safetyFixture(),
    "GET /api/alerts": [],
    "GET /api/settings": settingsFixture({ extras: { costs: false } }),
    "GET /api/about": {
      version: "0.5.0",
      commit: null,
      commits_since: 0,
      seen_version: "0.5.0",
      latest: null,
      release_check: false,
    },
    ...routes,
  });
  return renderAt(<More />, { path: "/more", url: "/more", state });
};
const rows = () =>
  screen
    .getAllByRole("link")
    .map((l) => l.querySelector(".kit-row-title")?.textContent)
    .filter(Boolean);

describe("More page", () => {
  it("goes back to Today by default and to the tab it was opened from", async () => {
    const { unmount } = open();
    expect(await screen.findByRole("link", { name: strings.pages.today })).toHaveAttribute("href", "/");
    unmount();
    open({}, { from: "/plants" });
    expect(await screen.findByRole("link", { name: strings.nav.plants })).toHaveAttribute("href", "/plants");
    expect(screen.queryByRole("link", { name: strings.pages.today })).toBeNull();
  });

  it("a fresh install lists Activity, Gallery, Guides and Settings only, and the version line", async () => {
    open();
    expect(await screen.findByText("Rhizel 0.5.0")).toBeInTheDocument();
    expect(rows()).toEqual(["Activity", "Gallery", "Guides", "Settings"]);
    expect(screen.getByRole("link", { name: "What's new" })).toHaveAttribute("href", "/settings/changelog");
    expect(screen.getByRole("link", { name: /Today/ })).toHaveAttribute("href", "/");
  });

  it("a full install lists Alerts and Safety first, and Costs with the extra", async () => {
    open({
      "GET /api/safety": safetyFixture({ in_use: true, badge: "ok" }),
      "GET /api/alerts": [alertFixture()],
      "GET /api/settings": settingsFixture(),
    });
    await waitFor(() =>
      expect(rows()).toEqual(["Alerts", "Safety", "Activity", "Gallery", "Guides", "Costs", "Settings"]),
    );
    expect(screen.getByRole("link", { name: /Alerts/ })).toHaveTextContent("1 needs a look");
    expect(screen.getByRole("link", { name: /Safety/ })).toHaveTextContent("All good");
  });

  it("Costs waits for the settings to answer, so a new install never flashes it", async () => {
    let answer: (settings: unknown) => void = () => {};
    open({ "GET /api/settings": () => new Promise((resolve) => (answer = resolve)) });
    expect(await screen.findByText("Rhizel 0.5.0")).toBeInTheDocument();
    expect(rows()).toEqual(["Activity", "Gallery", "Guides", "Settings"]);
    answer(settingsFixture());
    await waitFor(() => expect(rows()).toEqual(["Activity", "Gallery", "Guides", "Costs", "Settings"]));
  });

  it("with nothing to look at, Alerts says so", async () => {
    open({ "GET /api/safety": safetyFixture({ in_use: true, badge: "ok" }) });
    const row = await screen.findByRole("link", { name: /Alerts/ });
    expect(row).toHaveTextContent("Nothing needs a look");
  });

  it("beside the sidebar it redirects to Today", async () => {
    setWide(true);
    const view = open();
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/"));
  });
});

describe("pages under More on the phone", () => {
  it("Safety has a back link to More", async () => {
    mockApi({
      "GET /api/safety": safetyFixture({ in_use: true }),
      "GET /api/settings": settingsFixture(),
      "GET /api/alerts": [],
      "GET /api/auth/me": { ok: true },
    });
    renderAt(<Safety />, { path: "/safety", url: "/safety" });
    expect(await screen.findByRole("link", { name: strings.more.title })).toHaveAttribute("href", "/more");
  });

  it("Costs has a back link to More", async () => {
    mockApi({ "GET /api/settings": settingsFixture({ extras: { costs: false } }) });
    renderAt(<Costs />, { path: "/costs", url: "/costs" });
    const nav = await screen.findByText(strings.extras.costsOff);
    expect(nav).toBeInTheDocument();
    expect(within(document.body).getByRole("link", { name: strings.more.title })).toHaveAttribute("href", "/more");
  });
});
