import type { SafetyNodeView, SafetyOverview, SafetyProbeView } from "@rhizel/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PhoneSafetyLink } from "../src/components/BottomNav";
import { SideNav } from "../src/components/SideNav";
import { MaintenanceSheet } from "../src/components/safety/MaintenanceSheet";
import { MonthlyTestSheet } from "../src/components/safety/MonthlyTestSheet";
import { AlertRow } from "../src/components/sensors/AlertRow";
import { Safety } from "../src/pages/Safety";
import { System } from "../src/pages/System";
import { strings } from "../src/strings";
import { ROOM, SYS_ID, system } from "./fixtures";
import { mockApi, renderAt } from "./render";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

const RACK_ID = "11111111-1111-4111-8111-111111111111";

const masterNode = (o: Partial<SafetyNodeView> = {}): SafetyNodeView => ({
  id: "rz-rack-a1b2c3",
  name: "Rack controller",
  role: "rack",
  simulated: true,
  liveness: "online",
  rack_id: RACK_ID,
  rack_name: "Main rack",
  state: "ARMED",
  since: "2026-12-02T10:00:00Z",
  sources: [],
  bus: "ok",
  bus_role: "master",
  silenced_until: null,
  test_entity: null,
  test_until: null,
  maintenance: [],
  capabilities: ["safety_bus", "buzzer", "maintenance"],
  safety_at: "2026-12-02T10:00:00Z",
  last_seen_at: "2026-12-02T10:05:00Z",
  ...o,
});

const trayProbe = (o: Partial<SafetyProbeView> = {}): SafetyProbeView => ({
  node_id: "rz-rack-a1b2c3",
  node_name: "Rack controller",
  node_liveness: "online",
  simulated: true,
  rack_id: RACK_ID,
  rack_name: "Main rack",
  entity_id: "leak_tray_1",
  label: "Pepper DWC (leak tray 1)",
  kind: "tray",
  floor_sentinel: false,
  target: { type: "system", id: SYS_ID, name: "Pepper DWC" },
  verified_at: "2026-11-20T10:00:00Z",
  wet: false,
  quality: "ok",
  status: "ok",
  maintenance_until: null,
  testing_until: null,
  last_tested_at: "2026-11-20T10:00:00Z",
  last_test_result: "passed",
  test_due: false,
  days_since_test: 12,
  can_mute: true,
  ...o,
});

const floorProbe = (o: Partial<SafetyProbeView> = {}): SafetyProbeView => ({
  ...trayProbe(),
  entity_id: "leak_floor",
  label: "Main rack (floor sentinel)",
  kind: "floor",
  floor_sentinel: true,
  target: { type: "rack", id: RACK_ID, name: "Main rack" },
  can_mute: false,
  ...o,
});

function makeOverview(o: Partial<SafetyOverview> = {}): SafetyOverview {
  const m = masterNode();
  const p1 = trayProbe();
  const fl = floorProbe();
  return {
    push_ready: true,
    summary: {
      in_use: true,
      water_nodes: true,
      badge: "ok",
      worst_state: "ARMED",
      emergency: false,
      emergency_nodes: [],
      bus_disagreements: 0,
      active_maintenance: 0,
      active_tests: 0,
      tests_due: 0,
      commissioning_gaps: 0,
      total_probes: 2,
    },
    racks: [
      {
        id: RACK_ID,
        name: "Main rack",
        location_name: "Grow room",
        state: "ARMED",
        bus: "ok",
        bus_disagreement: false,
        has_buzzer: true,
        master_node_id: m.id,
        nodes: [m],
        probes: [p1],
        floor_sentinels: [fl],
        active_maintenance: [],
      },
    ],
    unassigned_nodes: [],
    probes: [p1, fl],
    commissioning: [],
    recent_events: [],
    ...o,
  };
}

describe("Safety page", () => {
  it("renders armed state, floor sentinel locked row, and persistent !push_ready warning banner", async () => {
    const ov = makeOverview({
      push_ready: false,
      summary: { ...makeOverview().summary, badge: "warn" },
    });
    mockApi({
      "GET /api/safety": ov,
      "GET /api/settings": { timezone: "UTC", developer_mode: false },
      "GET /api/auth/me": { ok: true },
    });
    renderAt(<Safety />, { path: "/safety", url: "/safety" });
    expect(await screen.findByText(strings.safety.pushWarnTitle)).toBeInTheDocument();
    expect(screen.getByText("Main rack")).toBeInTheDocument();
    expect(screen.getByText(strings.safety.floorNeverMuted)).toBeInTheDocument();
    // A probe is named after the system it watches, with the sensor in words on the line under it.
    expect(screen.getAllByText("Pepper DWC").length).toBeGreaterThan(0);
    expect(screen.getByText(/^Leak tray 1 · Dry · Armed$/)).toBeInTheDocument();
    expect(screen.queryByText(/leak_tray_1/)).toBeNull();
    // Healthy rows carry no badge: only the rack's own state.
    expect(screen.queryByText(strings.safety.busPill.ok)).toBeNull();
    expect(screen.getByText(strings.safety.rackState.ARMED!)).toBeInTheDocument();
    // The bus role in plain words, without the node's id (that is on the node page).
    expect(screen.getByText(/^Leads the safety bus/)).toBeInTheDocument();
    expect(screen.queryByText(/Bus master/)).toBeNull();
    expect(screen.queryByText(/rz-/)).toBeNull();
  });

  it("shows emergency banner, disables Ack while wet, and calls silence endpoint", async () => {
    const wetFloor = floorProbe({ wet: true, status: "wet" });
    const trippedMaster = masterNode({ state: "TRIPPED", sources: ["leak_floor"], bus: "tripped" });
    const ov = makeOverview({
      summary: {
        ...makeOverview().summary,
        badge: "danger",
        worst_state: "TRIPPED",
        emergency: true,
        emergency_nodes: [
          {
            id: trippedMaster.id,
            name: trippedMaster.name,
            rack_name: "Main rack",
            state: "TRIPPED",
            sources: ["leak_floor"],
            has_buzzer: true,
            silenced_until: null,
          },
        ],
      },
      racks: [
        {
          ...makeOverview().racks[0]!,
          state: "TRIPPED",
          bus: "tripped",
          nodes: [trippedMaster],
          floor_sentinels: [wetFloor],
        },
      ],
      probes: [trayProbe(), wetFloor],
    });
    const calls = mockApi({
      "GET /api/safety": ov,
      "GET /api/settings": { timezone: "UTC", developer_mode: false },
      "GET /api/auth/me": { ok: true },
      "POST /api/safety/nodes/rz-rack-a1b2c3/silence": { ok: true, data: { silenced_until: 9999999999 } },
    });
    renderAt(<Safety />, { path: "/safety", url: "/safety" });

    expect(await screen.findByText(/Safety bus tripped/)).toBeInTheDocument();
    // Ack button is disabled because floor sentinel is still wet (WS-STP-07).
    const ackBtn = screen.getByRole("button", { name: strings.safety.ackLatch });
    expect(ackBtn).toBeDisabled();

    // Silence buzzer works.
    await userEvent.click(screen.getByRole("button", { name: strings.safety.silenceBuzzer }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path === "/api/safety/nodes/rz-rack-a1b2c3/silence")).toBe(
        true,
      ),
    );
  });

  it("a rack's row controls are one family: one filled button at most, the rest outlines, badges as pills", async () => {
    const muted = trayProbe({ status: "maint", maintenance_until: "2099-01-01T00:00:00Z" });
    const armed = trayProbe({
      entity_id: "leak_tray_2",
      label: "Tomato DWC (leak tray 2)",
      target: { type: "system", id: "22222222-2222-4222-8222-222222222222", name: "Tomato DWC" },
    });
    const trippedMaster = masterNode({ state: "TRIPPED", sources: ["leak_tray_2"], bus: "tripped" });
    const ov = makeOverview({
      racks: [
        {
          ...makeOverview().racks[0]!,
          state: "TRIPPED",
          bus: "tripped",
          nodes: [trippedMaster],
          probes: [muted, armed],
        },
      ],
      probes: [muted, armed, floorProbe()],
    });
    mockApi({
      "GET /api/safety": ov,
      "GET /api/settings": { timezone: "UTC", developer_mode: false },
      "GET /api/auth/me": { ok: true },
    });
    renderAt(<Safety />, { path: "/safety", url: "/safety" });

    const silence = await screen.findByRole("button", { name: strings.safety.silence });
    const ack = screen.getByRole("button", { name: strings.safety.ackLatch });
    const manage = screen.getByRole("button", { name: strings.safety.manageAction });
    const maintenance = screen.getByRole("button", { name: strings.safety.maintenanceAction });
    const card = silence.closest(".safety-rack-card")!;
    // Every row button is the one compact size; only Silence is filled.
    for (const b of [silence, ack, manage, maintenance]) expect(b).toHaveClass("safety-btn-sm");
    expect(card.querySelectorAll(".safety-row .safety-btn-danger-solid")).toHaveLength(1);
    expect(silence).toHaveClass("safety-btn-danger-solid");
    for (const b of [ack, manage, maintenance]) expect(b).toHaveClass("button-outline");
    // The outlines differ in colour only: danger for the latch, warn while maintenance runs, plain otherwise.
    expect(ack).toHaveClass("safety-btn-danger-out");
    expect(manage).toHaveClass("safety-btn-warn-out");
    expect(manage).not.toHaveClass("safety-btn-warn");
    expect(maintenance).not.toHaveClass("safety-btn-warn-out");
    // Each row's buttons are one group, which takes its own line on a narrow phone: Silence and Acknowledge together.
    expect(silence.closest(".safety-row-btns")).not.toBeNull();
    expect(ack.closest(".safety-row-btns")).toBe(silence.closest(".safety-row-btns"));
    for (const b of [manage, maintenance]) expect(b.parentElement).toHaveClass("safety-row-btns");
    // The bus state is a badge, never a button.
    const pill = screen.getByText(strings.safety.busPill.tripped);
    expect(pill).toHaveClass("badge");
    expect(pill.closest("button")).toBeNull();
    // The countdown holds on to its word.
    expect(strings.safety.probeMuted("29:50")).toBe("Muted\u00A029:50");
  });

  it("shows bus disagreement alert notice on rack card", async () => {
    const ov = makeOverview({
      summary: { ...makeOverview().summary, badge: "danger", emergency: true, bus_disagreements: 1 },
      racks: [{ ...makeOverview().racks[0]!, bus: "disagreement", bus_disagreement: true }],
    });
    mockApi({
      "GET /api/safety": ov,
      "GET /api/settings": { timezone: "UTC", developer_mode: false },
      "GET /api/auth/me": { ok: true },
    });
    renderAt(<Safety />, { path: "/safety", url: "/safety" });
    expect(await screen.findByText(/Safety bus disagreement:/)).toBeInTheDocument();
  });
});

describe("MaintenanceSheet", () => {
  it("excludes floor sentinel from scopes and submits maintenance duration", async () => {
    const calls = mockApi({
      "POST /api/safety/nodes/rz-rack-a1b2c3/maintenance": { ok: true },
    });
    const onClose = vi.fn();
    renderAt(
      <MaintenanceSheet
        target={{ node: masterNode(), probes: [trayProbe(), floorProbe()], initialScope: "leak_tray_1" }}
        onClose={onClose}
      />,
      { path: "/safety", url: "/safety" },
    );
    expect(screen.queryByRole("button", { name: /floor sentinel/i })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "1 hour" }));
    await userEvent.click(screen.getByRole("button", { name: "Start 1 h" }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" &&
            c.path === "/api/safety/nodes/rz-rack-a1b2c3/maintenance" &&
            (c.body as { minutes: number }).minutes === 60,
        ),
      ).toBe(true),
    );
  });
});

describe("MonthlyTestSheet", () => {
  it("starts per-sensor test mode, handles Mark failed, and stops test mode on close", async () => {
    const calls = mockApi({
      "GET /api/settings": { timezone: "UTC", developer_mode: true },
      "POST /api/safety/nodes/rz-rack-a1b2c3/test-mode": {
        ok: true,
        data: { until: Math.floor(Date.now() / 1000) + 600 },
      },
      "POST /api/safety/tests": { id: "t1", node_id: "rz-rack-a1b2c3", entity_id: "leak_tray_1", result: "failed" },
    });
    const onClose = vi.fn();
    renderAt(<MonthlyTestSheet probes={[trayProbe()]} onClose={onClose} />, { path: "/safety", url: "/safety" });

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" &&
            c.path === "/api/safety/nodes/rz-rack-a1b2c3/test-mode" &&
            (c.body as { action: string }).action === "start",
        ),
      ).toBe(true),
    );
    expect(screen.getByText(strings.safety.sheet.testOnlyThisNotice)).toBeInTheDocument();
    // Something is running, so a way to stop it always stands in the foot, before the probe trips too.
    expect(screen.getByRole("button", { name: strings.safety.sheet.testEnd })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: strings.safety.sheet.testMarkFailed }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/safety/tests")).toBe(true));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" &&
            c.path === "/api/safety/nodes/rz-rack-a1b2c3/test-mode" &&
            (c.body as { action: string }).action === "stop",
        ),
      ).toBe(true),
    );
  });
});

describe("MonthlyTestSheet ordering", () => {
  it("sends the stop only after a start still on its way has answered, so the probe never stays in test mode", async () => {
    let answerStart: (v: unknown) => void = () => {};
    const calls = mockApi({
      "GET /api/settings": { timezone: "UTC", developer_mode: true },
      "POST /api/safety/nodes/rz-rack-a1b2c3/test-mode": (body: { action: string }) =>
        body.action === "start"
          ? new Promise((resolve) => {
              answerStart = resolve;
            })
          : { ok: true, data: {} },
    });
    const testModeCalls = () =>
      calls
        .filter((c) => c.path === "/api/safety/nodes/rz-rack-a1b2c3/test-mode")
        .map((c) => (c.body as { action: string }).action);
    const view = renderAt(<MonthlyTestSheet probes={[trayProbe()]} onClose={() => {}} />, {
      path: "/safety",
      url: "/safety",
    });
    await waitFor(() => expect(testModeCalls()).toEqual(["start"]));

    // Closed before the node answered the start.
    view.unmount();
    await new Promise((r) => setTimeout(r, 50));
    expect(testModeCalls()).toEqual(["start"]);

    answerStart({ ok: true, data: { until: Math.floor(Date.now() / 1000) + 600 } });
    await waitFor(() => expect(testModeCalls()).toEqual(["start", "stop"]));
  });
});

describe("Navigation shield badge & System quick maintenance", () => {
  it("shows emergency badge on SideNav and PhoneSafetyLink", async () => {
    const ov = makeOverview({ summary: { ...makeOverview().summary, badge: "danger", emergency: true } });
    mockApi({
      "GET /api/auth/me": { ok: true },
      "GET /api/tasks": [],
      "GET /api/alerts": [],
      "GET /api/about": { version: "0.4.2", latest: null, seen_version: "0.4.2" },
      "GET /api/safety": ov,
    });
    renderAt(
      <>
        <SideNav />
        <PhoneSafetyLink />
      </>,
      { path: "/", url: "/" },
    );
    await waitFor(() => expect(screen.getAllByRole("link", { name: /Safety \(emergency\)/ })).toHaveLength(2));
  });

  it("shows Maintenance button on a rack-covered System page", async () => {
    const sys = system({ id: SYS_ID, name: "Pepper DWC" });
    mockApi({
      [`GET /api/systems/${SYS_ID}`]: sys,
      "GET /api/plants": [],
      "GET /api/locations": [ROOM],
      [`GET /api/locations/${ROOM.id}`]: ROOM,
      "GET /api/safety": makeOverview(),
      "GET /api/alerts": [],
      "GET /api/care/status": [],
      "GET /api/readings/latest": {},
      [`GET /api/systems/${SYS_ID}/targets`]: [],
      [`GET /api/systems/${SYS_ID}/nodes`]: [],
      "GET /api/settings": { timezone: "UTC" },
      "GET /api/equipment": [],
      "GET /api/costs/summary": { total_minor: 0, energy_minor: 0, purchases_minor: 0, currency: "PLN" },
      "GET /api/photos": [],
      "GET /api/timeline": [],
    });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });
    expect(await screen.findByRole("button", { name: strings.safety.maintenanceAction })).toBeInTheDocument();
  });

  it("links rack-scoped and maintenance_expiring alerts to /safety", () => {
    renderAt(
      <ul>
        <AlertRow
          a={{
            id: "a1",
            kind: "bus_disagreement",
            severity: "critical",
            scope: { type: "rack", id: RACK_ID, name: "Main rack", system_ids: [] },
            metric: null,
            value: null,
            limit: null,
            opened_at: "2026-12-02T10:00:00Z",
            acked_at: null,
            closed_at: null,
            test: false,
          }}
        />
        <AlertRow
          a={{
            id: "a2",
            kind: "maintenance_expiring",
            severity: "warning",
            scope: { type: "node", id: "rz-rack-a1b2c3", name: "Rack controller", system_ids: [] },
            metric: "leak_tray_1",
            value: null,
            limit: null,
            opened_at: "2026-12-02T10:00:00Z",
            acked_at: null,
            closed_at: null,
            test: false,
          }}
        />
      </ul>,
      { path: "/alerts", url: "/alerts" },
    );
    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveAttribute("href", "/safety");
    expect(links[1]).toHaveAttribute("href", "/safety?extend=rz-rack-a1b2c3:leak_tray_1");
  });
});
