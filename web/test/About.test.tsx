import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Settings } from "../src/pages/Settings";
import { Shell } from "../src/routes";
import { page } from "../src/staleApp";
import { strings } from "../src/strings";
import { welcomeFixture } from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

// The app's bundled changelog, as a released app would have it.
vi.mock("../src/changelog", async () => {
  const { parseChangelog } = await import("@rhizel/shared");
  return {
    changelog: parseChangelog(`# Changelog

## Coming next

- Leaving with a key you haven't copied now asks first.

## 0.3.0 — 2026-12-09

- Back up and restore from Settings.

## 0.2.0 — 2026-12-01

- The version and a changelog in Settings.

## 0.1.0 — 2026-11-25

- Plants, rooms and systems.
`),
  };
});

const A = strings.about;
const about = (over: Record<string, unknown> = {}) => ({
  version: "0.1.0",
  commit: "a8337cd",
  commits_since: 3,
  seen_version: "0.1.0",
  latest: null,
  release_check: false,
  ...over,
});
const settings = (release_check = false) => ({ timezone: "UTC", release_check });

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  setWide(false);
});

describe("Settings › About", () => {
  const open = () => renderAt(<Settings section="about" />, { path: "/settings/about", url: "/settings/about" });

  it("a hidden, unfinished welcome guide has a quiet way back", async () => {
    let shown = false;
    const calls = mockApi({
      "GET /api/about": about(),
      "GET /api/settings": settings(),
      "GET /api/welcome": () => welcomeFixture({ show: shown }),
      "POST /api/welcome/show": () => {
        shown = true;
      },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: strings.welcome.showAgain }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/welcome/show")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("button", { name: strings.welcome.showAgain })).toBeNull());
  });

  it("no way back while the guide shows or once it is finished", async () => {
    mockApi({
      "GET /api/about": about(),
      "GET /api/settings": settings(),
      "GET /api/welcome": welcomeFixture({
        show: false,
        first_plant: { id: "p", name: "Basil", where: null, scope: null },
        care_logged: true,
        reminders_on: true,
      }),
    });
    open();
    await screen.findByRole("link", { name: /Version/ });
    expect(screen.queryByRole("button", { name: strings.welcome.showAgain })).toBeNull();
  });

  it("past a release, shows the version with the commit and how far past it this build is", async () => {
    mockApi({ "GET /api/about": about(), "GET /api/settings": settings() });
    open();
    const row = await screen.findByRole("link", { name: /Version 0\.1\.0\+a8337cd/ });
    expect(row).toHaveTextContent("3 changes since 0.1.0");
    expect(row).toHaveAttribute("href", "/settings/changelog");
    expect(screen.queryByRole("img", { name: A.newer })).toBeNull();
  });

  it("at a release, the plain version with its commit underneath", async () => {
    mockApi({ "GET /api/about": about({ commits_since: 0 }), "GET /api/settings": settings() });
    open();
    const row = await screen.findByRole("link", { name: /Version 0\.1\.0/ });
    expect(row).not.toHaveTextContent("+a8337cd");
    expect(row).toHaveTextContent("a8337cd");
    expect(row).not.toHaveTextContent("since");
  });

  it("a newer release gets a dot and a line; an older or equal one doesn't", async () => {
    const latest = { version: "0.2.0", url: "https://x/releases/v0.2.0", checked_at: "2026-12-02T08:00:00Z" };
    mockApi({ "GET /api/about": about({ latest, release_check: true }), "GET /api/settings": settings(true) });
    open();
    const row = await screen.findByRole("link", { name: /Version 0\.1\.0/ });
    expect(row).toHaveTextContent("0.2.0 is out");
    expect(within(row).getByRole("img", { name: A.newer })).toBeInTheDocument();
  });

  it("no dot when the check found the version already running", async () => {
    const latest = { version: "0.1.0", url: "u", checked_at: "2026-12-02T08:00:00Z" };
    mockApi({ "GET /api/about": about({ latest }), "GET /api/settings": settings(true) });
    open();
    const row = await screen.findByRole("link", { name: /Version 0\.1\.0/ });
    expect(row).not.toHaveTextContent("is out");
    expect(screen.queryByRole("img", { name: A.newer })).toBeNull();
  });

  it("switching the check off hides what it found", async () => {
    const latest = { version: "0.2.0", url: "u", checked_at: "2026-12-02T08:00:00Z" };
    mockApi({ "GET /api/about": about({ latest, release_check: false }), "GET /api/settings": settings(false) });
    open();
    const row = await screen.findByRole("link", { name: /Version 0\.1\.0/ });
    expect(row).not.toHaveTextContent("is out");
    expect(screen.queryByRole("img", { name: A.newer })).toBeNull();
  });

  it("a dev build says so", async () => {
    mockApi({
      "GET /api/about": about({ version: "dev", commit: null, commits_since: 0 }),
      "GET /api/settings": settings(),
    });
    open();
    expect(await screen.findByRole("link", { name: new RegExp(A.dev) })).toBeInTheDocument();
  });

  it("the switch turns the release check on", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/about": about(),
      "GET /api/settings": settings(),
      "PATCH /api/settings": settings(true),
    });
    open();
    const sw = await screen.findByRole("switch", { name: A.check });
    expect(sw).toHaveAttribute("aria-checked", "false");
    await user.click(sw);
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ release_check: true }));
  });
});

describe("Changelog page", () => {
  const open = () =>
    renderAt(<Settings section="general" page="changelog" />, {
      path: "/settings/changelog",
      url: "/settings/changelog",
    });

  it("lists releases newest first, and this build's unreleased lines when it's ahead", async () => {
    mockApi({ "GET /api/about": about({ version: "0.3.0" }), "GET /api/settings": settings() });
    open();
    expect(await screen.findByRole("heading", { name: A.changelog })).toBeInTheDocument();
    expect(await screen.findByText("You're on 0.3.0+a8337cd.")).toBeInTheDocument();
    const inBuild = screen.getByRole("region", { name: "0.3.0+a8337cd" });
    expect(inBuild).toHaveTextContent(A.notReleased);
    expect(inBuild).toHaveTextContent("Leaving with a key you haven't copied now asks first.");
    const versions = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(versions).toEqual(["0.3.0+a8337cd", "0.3.0", "0.2.0", "0.1.0"]);
    expect(screen.getByText("9 Dec 2026")).toBeInTheDocument();
  });

  it("a build at its release has no unreleased card", async () => {
    mockApi({ "GET /api/about": about({ version: "0.3.0", commits_since: 0 }), "GET /api/settings": settings() });
    open();
    await screen.findByRole("heading", { name: "0.3.0" });
    expect(await screen.findByText("You're on 0.3.0 (a8337cd).")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /\+a8337cd/ })).toBeNull();
  });
});

describe("What's new", () => {
  const shell = (over: Record<string, unknown>) => {
    const calls = mockApi({
      "GET /api/auth/me": { ok: true },
      "GET /api/about": about(over),
      "POST /api/about/seen": undefined,
    });
    renderAt(<Shell />, { path: "/", url: "/" });
    return calls;
  };

  it("after an upgrade: every release since the last seen, newest first; Got it records it", async () => {
    const user = userEvent.setup();
    const calls = shell({ version: "0.3.0", seen_version: "0.1.0", commits_since: 0 });
    const sheet = await screen.findByRole("dialog", { name: A.whatsNew });
    expect(sheet).toHaveTextContent(A.updatedTo("0.3.0"));
    expect(
      within(sheet)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(["0.3.0", "0.2.0"]);
    expect(sheet).toHaveTextContent("Back up and restore from Settings.");
    expect(sheet).not.toHaveTextContent("Plants, rooms and systems.");
    await user.click(within(sheet).getByRole("button", { name: A.gotIt }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.some((c) => c.method === "POST" && c.path === "/api/about/seen")).toBe(true);
  });

  it("an older cached app (the server is on a release it doesn't know) shows nothing and reloads once", async () => {
    const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
    shell({ version: "0.4.0", seen_version: "0.3.0", commits_since: 0 });
    await screen.findByRole("navigation", { name: "Main" });
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("nothing when already seen or on a dev build", async () => {
    shell({ version: "0.3.0", seen_version: "0.3.0" });
    await screen.findByRole("navigation", { name: "Main" });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("sidebar", () => {
  it("the footer's Settings link carries the dot while a newer version is out", async () => {
    setWide(true);
    const latest = { version: "0.4.0", url: "u", checked_at: "2026-12-10T08:00:00Z" };
    mockApi({
      "GET /api/auth/me": { ok: true },
      "GET /api/about": about({ version: "0.3.0", seen_version: "0.3.0", latest, release_check: true }),
    });
    renderAt(<Shell />, { path: "/", url: "/" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const link = await within(nav).findByRole("link", { name: /Settings/ });
    expect(link).toHaveAttribute("href", "/settings");
    expect(await within(link).findByRole("img", { name: A.newer })).toBeInTheDocument();
  });
});
