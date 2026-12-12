import type { AlertView } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { BottomNav, PhoneSafetyLink } from "../src/components/BottomNav";
import { SideNav } from "../src/components/SideNav";
import { AlertBanners } from "../src/components/sensors/AlertBanner";
import { Alerts } from "../src/pages/Alerts";
import { Today } from "../src/pages/Today";
import { strings } from "../src/strings";
import { SYS_ID } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

afterEach(() => localStorage.clear());

const OTHER = "99999999-9999-4999-8999-999999999999";
const alert = (o: Partial<AlertView> = {}): AlertView => ({
  id: "a1",
  scope: { type: "reservoir", id: "r1", name: "Pepper bucket", system_ids: [SYS_ID] },
  kind: "out_of_range",
  metric: "water_c",
  severity: "critical",
  opened_at: new Date(Date.now() - 3600_000).toISOString(),
  closed_at: null,
  acked_at: null,
  value: 26.4,
  limit: 26,
  test: false,
  ...o,
});
const offline = alert({
  id: "a2",
  kind: "node_offline",
  metric: null,
  severity: "warning",
  value: null,
  limit: null,
  scope: { type: "node", id: "rz-pot-1", name: "Basil pot", system_ids: [OTHER] },
});

describe("Today", () => {
  it("shows what needs a look, urgent first, and Got it takes it off", async () => {
    let list = [offline, alert()];
    const calls = mockApi({
      "GET /api/tasks": [],
      "GET /api/settings": { timezone: "UTC" },
      "GET /api/alerts": () => list,
      "POST /api/alerts/a1/ack": () => {
        list = list.map((a) => (a.id === "a1" ? { ...a, acked_at: new Date().toISOString() } : a));
        return list.find((a) => a.id === "a1");
      },
    });
    renderAt(<Today />, { path: "/", url: "/" });
    const section = await screen.findByRole("region", { name: strings.alerts.needsLook(2) });
    const rows = within(section).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Urgent");
    expect(rows[0]).toHaveTextContent("Water is 26.4 °C (limit 26)");
    expect(rows[0]).toHaveTextContent("Pepper bucket");
    expect(rows[1]).toHaveTextContent("Node offline");
    await userEvent.click(within(rows[0]!).getByRole("button", { name: strings.alerts.gotIt }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/alerts/a1/ack")).toBe(true));
    expect(await screen.findByRole("region", { name: strings.alerts.needsLook(1) })).toBeInTheDocument();
  });

  it("shows nothing when all is well", async () => {
    mockApi({ "GET /api/tasks": [], "GET /api/settings": { timezone: "UTC" }, "GET /api/alerts": [] });
    renderAt(<Today />, { path: "/", url: "/" });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("region", { name: /Needs a look/ })).toBeNull();
  });
});

describe("system page banners", () => {
  it("one per open alert, the urgent one filled; seen ones stay until they clear", async () => {
    mockApi({ "GET /api/alerts": [alert({ acked_at: new Date().toISOString() }), offline] });
    renderAt(<AlertBanners systemId={SYS_ID} />, { path: "/", url: "/" });
    const region = await screen.findByRole("region", { name: strings.alerts.title });
    const banners = within(region).getAllByRole("status");
    expect(banners).toHaveLength(2);
    expect(banners[0]).toHaveAttribute("data-urgent", "true");
    expect(banners[0]).toHaveTextContent("Water is 26.4 °C");
    expect(within(banners[0]!).queryByRole("button", { name: strings.alerts.gotIt })).toBeNull();
    expect(within(banners[1]!).getByRole("button", { name: strings.alerts.gotIt })).toBeInTheDocument();
  });
});

describe("alerts list", () => {
  it("open first, then the last 30 days; filtered by system; test ones marked", async () => {
    const closed = alert({
      id: "a3",
      severity: "warning",
      closed_at: new Date().toISOString(),
      value: 24.6,
      limit: 24,
    });
    const test = alert({ id: "a4", severity: "warning", metric: "humidity_pct", value: 38, limit: 50, test: true });
    const calls = mockApi({
      "GET /api/alerts": [alert(), offline, test, closed],
      "GET /api/systems": [{ id: SYS_ID, name: "Pepper bucket", status: "active" }],
    });
    renderAt(<Alerts />, { path: "/alerts", url: "/alerts" });
    const open = await screen.findByRole("region", { name: strings.alerts.open(3) });
    expect(within(open).getAllByRole("listitem")).toHaveLength(3);
    expect(within(open).getByText(strings.nodes.testBadge)).toBeInTheDocument();
    const recent = screen.getByRole("region", { name: strings.alerts.recent });
    expect(within(recent).getAllByRole("listitem")).toHaveLength(1);
    await userEvent.selectOptions(screen.getByLabelText(strings.alerts.filter), SYS_ID);
    await waitFor(() => expect(calls.some((c) => c.path === "/api/alerts" && c.method === "GET")).toBe(true));
  });
});

describe("alerts list when it can't load", () => {
  it("says so instead of staying a skeleton, without talking about changes", async () => {
    mockApi({
      "GET /api/alerts": httpError(500, "Broken", "internal"),
      "GET /api/systems": [],
      "GET /api/settings": { timezone: "UTC" },
    });
    renderAt(<Alerts />, { path: "/alerts", url: "/alerts" });
    expect(await screen.findByRole("alert")).toHaveTextContent(strings.errors.loadInternal);
    expect(screen.queryByText(/Your changes/)).toBeNull();
  });
});

describe("nav", () => {
  it("counts open alerts nobody has seen", async () => {
    mockApi({
      "GET /api/auth/me": { authenticated: true },
      "GET /api/tasks": [],
      "GET /api/about": { version: "dev" },
      "GET /api/alerts": [alert(), offline, alert({ id: "a5", acked_at: new Date().toISOString() })],
    });
    renderAt(<SideNav />, { path: "/", url: "/" });
    expect(await screen.findByRole("link", { name: strings.alerts.badge(2) })).toBeInTheDocument();
  });

  it("stays off the phone's bottom bar (the bell on Today leads there)", async () => {
    mockApi({
      "GET /api/auth/me": { authenticated: true },
      "GET /api/tasks": [],
      "GET /api/about": { version: "dev" },
    });
    renderAt(<BottomNav />, { path: "/", url: "/" });
    const nav = await screen.findByRole("navigation");
    expect(within(nav).queryByRole("link", { name: /Alerts/ })).toBeNull();
    expect(within(nav).getByRole("link", { name: strings.nav.propagation })).toBeInTheDocument();
  });
});

describe("sinceText", () => {
  it("leaves the time it's given alone", async () => {
    const { sinceText } = await import("../src/components/sensors/alertWords");
    const now = new Date("2026-11-28T15:00:00Z");
    sinceText("2026-11-28T14:20:00Z", now);
    expect(now.toISOString()).toBe("2026-11-28T15:00:00.000Z");
  });
  it("is the clock time today, then the shared wording with the year when it isn't this one", async () => {
    const { sinceText } = await import("../src/components/sensors/alertWords");
    const now = new Date(2026, 10, 28, 15, 0);
    expect(sinceText(new Date(2026, 10, 28, 9, 5).toISOString(), now)).toBe("09:05");
    expect(sinceText(new Date(2026, 10, 27, 12, 0).toISOString(), now)).toBe("yesterday");
    expect(sinceText(new Date(2026, 10, 25, 12, 0).toISOString(), now)).toBe("3 d ago");
    expect(sinceText(new Date(2025, 10, 24, 12, 0).toISOString(), now)).toBe("24 Nov 2025");
  });
});

describe("Safety while it has not answered", () => {
  it("the phone shield shows until /api/safety answers (spec 06: unknown is not safe)", async () => {
    mockApi({ "GET /api/auth/me": { authenticated: true }, "GET /api/safety": () => new Promise(() => {}) });
    renderAt(<PhoneSafetyLink />, { path: "/", url: "/" });
    expect(await screen.findByRole("link", { name: strings.safety.nav })).toBeInTheDocument();
  });
});
