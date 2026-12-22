import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { settingsFixture } from "./fixtures";
import { setWide } from "./media";
import { basil } from "./nodeFixtures";
import { httpError, mockApi, renderAt } from "./render";

afterEach(() => {
  setWide(false);
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.palette;
  delete document.documentElement.dataset.photoFit;
});

const notify = {
  apprise: { available: true },
  targets: [],
  push: { public_key: "BAAA", devices: [] },
  heartbeat: {
    enabled: false,
    host: null,
    fail_set: false,
    every_min: 5,
    timeout_s: 10,
    retries: 2,
    retry_delay_s: 30,
    status: { ok_at: null, error: null, error_at: null },
  },
  push_ready: false,
};

describe("Settings", () => {
  it("phone: a list of sections, each its own page", async () => {
    mockApi({ "GET /api/notify": notify });
    renderAt(<Settings />, { path: "/settings", url: "/settings" });
    const nav = screen.getByRole("navigation", { name: strings.pages.settings });
    expect(within(nav).getByRole("link", { name: /Look and time/ })).toHaveAttribute("href", "/settings/general");
    expect(screen.queryByRole("navigation", { name: strings.gallery.title })).toBeNull();
    expect(within(nav).getByRole("link", { name: /Notifications/ })).toHaveAttribute("href", "/settings/notifications");
    expect(within(nav).getByRole("link", { name: /Plant kinds/ })).toHaveAttribute("href", "/settings/species");
    expect(screen.queryByLabelText(strings.settings.timezone)).toBeNull();
  });

  it("PC: the section list and the section side by side", async () => {
    setWide(true);
    mockApi({
      "GET /api/settings": {
        timezone: "UTC",
        digest_time: "08:00",
        quiet_hours: { from: "22:00", to: "07:00" },
        escalate_after_days: 3,
      },
      "GET /api/notify": notify,
    });
    renderAt(<Settings section="notifications" />, { path: "/settings/notifications", url: "/settings/notifications" });
    const nav = screen.getByRole("navigation", { name: strings.pages.settings });
    expect(within(nav).getByRole("link", { name: /Notifications/ })).toHaveAttribute("aria-current", "page");
    expect(
      screen.getByRole("heading", { level: 1, name: strings.settings.sections.notifications }),
    ).toBeInTheDocument();
  });

  it("PC: /settings shows General", async () => {
    setWide(true);
    mockApi({ "GET /api/settings": { timezone: "UTC" } });
    renderAt(<Settings />, { path: "/settings", url: "/settings" });
    expect(await screen.findByLabelText(strings.settings.timezone)).toBeInTheDocument();
  });

  it("timezone can be changed in General", async () => {
    const calls = mockApi({
      "GET /api/settings": { timezone: "UTC" },
      "PATCH /api/settings": { timezone: "Europe/Warsaw" },
    });
    renderAt(<Settings section="general" />, { path: "/settings/general", url: "/settings/general" });
    const select = await screen.findByLabelText(strings.settings.timezone);
    await waitFor(() => expect(select).toHaveValue("UTC"));
    await userEvent.selectOptions(select, "Europe/Warsaw");
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ timezone: "Europe/Warsaw" }));
  });

  it("appearance is chosen in General", async () => {
    mockApi({ "GET /api/settings": { timezone: "UTC" } });
    renderAt(<Settings section="general" />, { path: "/settings/general", url: "/settings/general" });
    await userEvent.click(screen.getByRole("button", { name: "Light" }));
    expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "true");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("color scheme is chosen in General", async () => {
    mockApi({ "GET /api/settings": { timezone: "UTC" } });
    renderAt(<Settings section="general" />, { path: "/settings/general", url: "/settings/general" });
    const group = screen.getByRole("radiogroup", { name: strings.settings.colorScheme });
    expect(within(group).getByRole("radio", { name: "Default" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(within(group).getByRole("radio", { name: "Terracotta" }));
    expect(within(group).getByRole("radio", { name: "Terracotta" })).toHaveAttribute("aria-checked", "true");
    expect(document.documentElement.dataset.palette).toBe("terracotta");
    await userEvent.click(within(group).getByRole("radio", { name: "Default" }));
    expect(document.documentElement.dataset.palette).toBeUndefined();
  });

  it("photo fit is chosen in General", async () => {
    mockApi({ "GET /api/settings": { timezone: "UTC" } });
    renderAt(<Settings section="general" />, { path: "/settings/general", url: "/settings/general" });
    const group = screen.getByRole("radiogroup", { name: strings.settings.photos });
    const fill = within(group).getByRole("radio", { name: /^Fill\b/ });
    const fit = within(group).getByRole("radio", { name: /^Fit\b/ });
    const stretch = within(group).getByRole("radio", { name: /^Stretch\b/ });
    expect(fill).toHaveAttribute("aria-checked", "true");
    expect(fit).toHaveAttribute("aria-checked", "false");
    expect(stretch).toHaveAttribute("aria-checked", "false");
    expect(document.documentElement.dataset.photoFit).toBeUndefined();
    await userEvent.click(fit);
    expect(fit).toHaveAttribute("aria-checked", "true");
    expect(fill).toHaveAttribute("aria-checked", "false");
    expect(document.documentElement.dataset.photoFit).toBe("fit");
    await userEvent.click(stretch);
    expect(stretch).toHaveAttribute("aria-checked", "true");
    expect(fit).toHaveAttribute("aria-checked", "false");
    expect(document.documentElement.dataset.photoFit).toBe("stretch");
    await userEvent.click(fill);
    expect(fill).toHaveAttribute("aria-checked", "true");
    expect(document.documentElement.dataset.photoFit).toBeUndefined();
  });

  it("the Light measure reads Lux by default, patches on change and shows a failure", async () => {
    let saved: object = {};
    const calls = mockApi({
      "GET /api/settings": () => ({ timezone: "UTC", ...saved }),
      "PATCH /api/settings": (body: unknown) => {
        saved = body as object;
        return { timezone: "UTC", ...saved };
      },
    });
    renderAt(<Settings section="general" />, { path: "/settings/general", url: "/settings/general" });
    const group = await screen.findByRole("group", { name: strings.settings.light });
    expect(within(group).getByRole("button", { name: "Lux" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(group).getByRole("button", { name: "Both" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ light_display: "both" }));
    await waitFor(() =>
      expect(within(group).getByRole("button", { name: "Both" })).toHaveAttribute("aria-pressed", "true"),
    );
  });

  it("a refused Light change shows the server's sentence", async () => {
    mockApi({
      "GET /api/settings": { timezone: "UTC", light_display: "dli" },
      "PATCH /api/settings": httpError(409, "Nope"),
    });
    renderAt(<Settings section="general" />, { path: "/settings/general", url: "/settings/general" });
    const group = await screen.findByRole("group", { name: strings.settings.light });
    await waitFor(() =>
      expect(within(group).getByRole("button", { name: "DLI" })).toHaveAttribute("aria-pressed", "true"),
    );
    await userEvent.click(within(group).getByRole("button", { name: "Lux" }));
    expect(await screen.findByText(/Nope/)).toBeInTheDocument();
  });

  it("export links", async () => {
    mockApi({
      "GET /api/backups": {
        dir: "/data/backups",
        time: "03:30",
        keep: 14,
        last: null,
        running: false,
        files: [],
        empty: false,
      },
      "GET /api/settings": { timezone: "UTC", backup_time: "03:30", backup_keep: 14 },
    });
    renderAt(<Settings section="data" />, { path: "/settings/data", url: "/settings/data" });
    const json = await screen.findByRole("link", { name: /Everything \(JSON\)/ });
    expect(json).toHaveAttribute("href", "/api/export.json");
    expect(json).toHaveAttribute("download");
    const care = screen.getByRole("link", { name: "Care log (CSV)" });
    expect(care).toHaveAttribute("href", "/api/export/maintenance.csv");
    expect(care).toHaveAttribute("download");
    expect(screen.getByRole("link", { name: "Notes (CSV)" })).toHaveAttribute("href", "/api/export/journal.csv");
    expect(screen.getByText(strings.exportData.photos)).toBeInTheDocument();
  });

  it("phone: Backups is in the section list", () => {
    mockApi({ "GET /api/notify": notify });
    renderAt(<Settings />, { path: "/settings", url: "/settings" });
    expect(
      within(screen.getByRole("navigation", { name: strings.pages.settings })).getByRole("link", { name: /Backups/ }),
    ).toHaveAttribute("href", "/settings/data");
  });

  it("PC: Species uses the split header without a redundant Settings back link", async () => {
    setWide(true);
    mockApi({ "GET /api/notify": notify, "GET /api/species": [] });
    renderAt(<Settings section="species" />, { path: "/settings/species", url: "/settings/species" });
    expect(screen.getByRole("heading", { level: 1, name: strings.settings.sections.species })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: strings.pages.settings })).toBeNull();
  });

  it("phone: Species shows the TopBar back link to Settings", async () => {
    mockApi({ "GET /api/species": [] });
    renderAt(<Settings section="species" />, { path: "/settings/species", url: "/settings/species" });
    expect(screen.getByRole("heading", { level: 1, name: strings.settings.sections.species })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: strings.pages.settings })).toHaveAttribute("href", "/settings");
  });
});

describe("Settings sections and Extras", () => {
  const rowLabels = (nav: HTMLElement) =>
    within(nav)
      .getAllByRole("link")
      .map((l) => l.querySelector(".kit-row-title, .side-nav-label")?.textContent);

  it("phone: Look and time, Notifications, Plant kinds, Backups, then Extras, then About", async () => {
    mockApi({
      "GET /api/notify": notify,
      "GET /api/settings": settingsFixture(),
      "GET /api/about": {
        version: "0.5.0",
        commit: null,
        commits_since: 0,
        seen_version: "0.5.0",
        latest: null,
        release_check: false,
      },
    });
    renderAt(<Settings />, { path: "/settings", url: "/settings" });
    const navs = screen.getAllByRole("navigation");
    expect(rowLabels(navs[0]!)).toEqual(["Look and time", "Notifications", "Plant kinds", "Backups", "Password"]);
    expect(screen.getByRole("heading", { name: "Extras" })).toBeInTheDocument();
    expect(rowLabels(navs[1]!)).toEqual(["About"]);
    await waitFor(() =>
      expect(screen.getByRole("link", { name: /About/ })).toHaveTextContent("Version 0.5.0 · What's new"),
    );
    expect(screen.getByRole("link", { name: strings.more.title })).toHaveAttribute("href", "/more");
  });

  it("wide: the sidebar lists the same sections and no Money, Nodes or Assistants of their own", async () => {
    setWide(true);
    mockApi({
      "GET /api/notify": notify,
      "GET /api/settings": settingsFixture({ extras: { costs: false, nodes: false, assistants: false } }),
    });
    renderAt(<Settings section="extras" />, { path: "/settings/extras", url: "/settings/extras" });
    const nav = screen.getByRole("navigation", { name: strings.pages.settings });
    await waitFor(() =>
      expect(rowLabels(nav)).toEqual([
        "Look and time",
        "Notifications",
        "Plant kinds",
        "Backups",
        "Password",
        "Extras",
        "About",
      ]),
    );
  });

  it("wide: an enabled extra with settings is listed under Extras", async () => {
    setWide(true);
    mockApi({
      "GET /api/notify": notify,
      "GET /api/settings": settingsFixture({ extras: { costs: true, nodes: false, assistants: false } }),
    });
    renderAt(<Settings section="extras" />, { path: "/settings/extras", url: "/settings/extras" });
    const nav = screen.getByRole("navigation", { name: strings.pages.settings });
    await waitFor(() =>
      expect(rowLabels(nav)).toEqual([
        "Look and time",
        "Notifications",
        "Plant kinds",
        "Backups",
        "Password",
        "Extras",
        "Costs",
        "About",
      ]),
    );
    expect(within(nav).getByRole("link", { name: "Costs" })).toHaveAttribute("href", "/settings/money");
  });

  it("a switch PATCHes the extra and the page follows", async () => {
    const user = userEvent.setup();
    let costs = false;
    const calls = mockApi({
      "GET /api/settings": () => settingsFixture({ extras: { costs } }),
      "PATCH /api/settings": (body: unknown) => {
        costs = (body as { extras: { costs: boolean } }).extras.costs;
        return settingsFixture({ extras: { costs } });
      },
      "GET /api/nodes": [],
      "GET /api/keys": [],
    });
    renderAt(<Settings section="extras" />, { path: "/settings/extras", url: "/settings/extras" });
    const sw = await screen.findByRole("switch", { name: "Costs" });
    await waitFor(() => expect(sw).toHaveAttribute("aria-checked", "false"));
    await user.click(sw);
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ extras: { costs: true } }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Costs" })).toHaveAttribute("aria-checked", "true"));
  });

  it("Sensor nodes stays on while a node exists, and says why", async () => {
    mockApi({
      "GET /api/settings": settingsFixture(),
      "GET /api/nodes": [basil],
      "GET /api/keys": [],
    });
    renderAt(<Settings section="extras" />, { path: "/settings/extras", url: "/settings/extras" });
    const sw = await screen.findByRole("switch", { name: "Sensor nodes" });
    await waitFor(() => expect(sw).toBeDisabled());
    expect(screen.getByText(strings.extras.lockedNodes)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Costs" })).toBeEnabled();
  });

  it("a refused switch shows the server's sentence", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /api/settings": settingsFixture(),
      "PATCH /api/settings": httpError(409, "Revoke the assistant keys first."),
      "GET /api/nodes": [],
      "GET /api/keys": [],
    });
    renderAt(<Settings section="extras" />, { path: "/settings/extras", url: "/settings/extras" });
    const sw = await screen.findByRole("switch", { name: "Assistants" });
    await waitFor(() => expect(sw).toBeEnabled());
    await user.click(sw);
    expect(await screen.findByText("Revoke the assistant keys first.")).toBeInTheDocument();
  });

  it("settings of an extra that is off say so and can switch it on", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/settings": settingsFixture({ extras: { costs: false } }),
      "PATCH /api/settings": settingsFixture(),
    });
    renderAt(<Settings section="money" />, { path: "/settings/money", url: "/settings/money" });
    expect(await screen.findByText("Costs is disabled")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Enable" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ extras: { costs: true } }));
  });
});
