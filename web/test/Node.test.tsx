import { BUILTIN_TEMPLATES, type NodeView } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Node } from "../src/pages/Node";
import { strings } from "../src/strings";
import { setMedia, setWide } from "./media";
import { OWN_TEMPLATE_ID, ownTemplate, potView, waiting } from "./nodeFixtures";
import { httpError, mockApi, renderAt } from "./render";

vi.mock("uplot", () => ({
  default: class {
    static paths = { stepped: () => () => null };
    setSize() {}
    destroy() {}
  },
}));
vi.mock("uplot/dist/uPlot.min.css", () => ({}));

const N = strings.nodes;
const open = (id = potView.id) => renderAt(<Node />, { path: "/nodes/:id", url: `/nodes/${id}` });
const systems = [
  {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Pepper bucket",
    type: "dwc",
    status: "active",
    is_test: false,
    reservoir: { id: "r1", volume_l: 20 },
    location_id: "l1",
  },
  {
    id: "44444444-4444-4444-8444-444444444444",
    name: "Monstera",
    type: "soil_pot",
    status: "active",
    is_test: false,
    reservoir: null,
    location_id: "l1",
  },
];

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-25T15:00:00Z") }));
afterEach(() => {
  vi.useRealTimers();
  setMedia({});
});

const soilPot = {
  pot_type: "soil_pot",
  template: null,
  ports: { a: "moisture", b: "none" },
  trigger: { mode: "now" },
  button: "watered",
  watch: { state: "ok" },
  last_attention: null,
};

describe("node page", () => {
  it("shows status, battery with volts, the pending wake interval, sensors and recent events", async () => {
    mockApi({ [`GET /api/nodes/${potView.id}`]: potView, "GET /api/settings": { timezone: "UTC" } });
    open();
    expect(await screen.findByRole("heading", { name: "Monstera pot" })).toBeInTheDocument();
    expect(screen.getByText(/Asleep since 14:20/)).toBeInTheDocument();
    expect(screen.getByText(/Next wake ~17:20/)).toBeInTheDocument();
    expect(screen.getByText("82 %")).toBeInTheDocument();
    expect(screen.getByText("3.91 V")).toBeInTheDocument();
    expect(screen.getByText(N.appliesAtWake("17:20"))).toBeInTheDocument();
    const sensors = screen.getByRole("region", { name: N.sensors });
    expect(within(sensors).getByText("Soil moisture")).toBeInTheDocument();
    expect(within(sensors).getByText("44 %")).toBeInTheDocument();
    expect(within(sensors).getByText(/41–58 %/)).toBeInTheDocument();
    expect(within(sensors).getByText(/^Leaf wetness/)).toBeInTheDocument();
    expect(screen.getByText(N.events.config_applied!)).toBeInTheDocument();
    expect(screen.getByText("Firmware 0.3.1 · esp32-s3-mini-1")).toBeInTheDocument();
  });

  it("on a computer the page has two columns: sensors and settings, and the pot's own settings", async () => {
    setWide(true);
    mockApi({
      [`GET /api/nodes/${potView.id}`]: { ...potView, pot: soilPot },
      "GET /api/nodes": [],
      "GET /api/settings": { timezone: "UTC" },
    });
    const { container } = open();
    await screen.findByRole("heading", { name: "Monstera pot" });
    const cols = container.querySelectorAll(".node-cols > .node-col");
    expect(cols).toHaveLength(2);
    expect(within(cols[0] as HTMLElement).getByRole("region", { name: N.sensors })).toBeInTheDocument();
    expect(within(cols[1] as HTMLElement).getByRole("region", { name: N.pot.group })).toBeInTheDocument();
  });

  it("shows the guides about the node", async () => {
    const calls = mockApi({
      [`GET /api/nodes/${potView.id}`]: potView,
      "GET /api/settings": { timezone: "UTC" },
      "GET /api/guides": [{ id: "g1", title: "Probe care", covers: { type: "node", id: potView.id, name: "Pot" } }],
    });
    open();
    expect(await screen.findByRole("link", { name: /Guides.*Probe care/ })).toHaveAttribute("href", "/guides/g1");
    expect(calls.some((c) => c.path === "/api/guides")).toBe(true);
  });

  it("on a phone it stays one column", async () => {
    setWide(false);
    mockApi({ [`GET /api/nodes/${potView.id}`]: potView, "GET /api/settings": { timezone: "UTC" } });
    const { container } = open();
    await screen.findByRole("heading", { name: "Monstera pot" });
    expect(container.querySelector(".node-cols")).toBeNull();
  });

  it("recent events name the sensor, and Assign sensors is not repeated at the bottom", async () => {
    const view = {
      ...potView,
      has_unbound: true,
      events: [
        { time: "2026-11-25T14:00:00Z", type: "leak_detected", entity_id: "leak_tray_2", data: {} },
        ...potView.events,
      ],
    };
    mockApi({ [`GET /api/nodes/${potView.id}`]: view, "GET /api/settings": { timezone: "UTC" } });
    open();
    expect(await screen.findByText("Leak detected (leak tray 2)")).toBeInTheDocument();
    // The notice's button and the link by "Sensors" stay; the old row in the list at the bottom is gone.
    expect(screen.getAllByRole("button", { name: N.page.editBindings })).toHaveLength(2);
  });

  it("a pot node whose only unassigned sensors are optional shows a calm line, not a warning", async () => {
    const view = {
      ...potView,
      has_unbound: true,
      pot: soilPot,
    } as unknown as NodeView;
    mockApi({ [`GET /api/nodes/${potView.id}`]: view, "GET /api/settings": { timezone: "UTC" } });
    open();
    expect(await screen.findByText(N.page.optionalUnbound)).toBeInTheDocument();
    expect(screen.queryByText(N.page.newUnbound)).toBeNull();
  });

  it("a pot node whose own port sensor is unassigned still warns", async () => {
    const view = {
      ...potView,
      has_unbound: true,
      pot: soilPot,
      entities: potView.entities.map((e) => (e.id === "soil_moisture" ? { ...e, bound: false } : e)),
    } as unknown as NodeView;
    mockApi({ [`GET /api/nodes/${potView.id}`]: view, "GET /api/settings": { timezone: "UTC" } });
    open();
    expect(await screen.findByText(N.page.newUnbound)).toBeInTheDocument();
  });

  it("a sensor opens its chart", async () => {
    const calls = mockApi({
      [`GET /api/nodes/${potView.id}`]: potView,
      "GET /api/settings": { timezone: "UTC" },
      [`GET /api/nodes/${potView.id}/entities/soil_moisture/series`]: {
        points: [],
        binary: false,
        unit: "%",
        stats: null,
        manual: [],
        care: [],
        gaps: [],
        limits: {},
        band: null,
      },
    });
    open();
    const row = await screen.findByRole("button", { name: strings.chart.open("Soil moisture") });
    await userEvent.click(row);
    expect(await screen.findByText(strings.chart.empty)).toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith("/series"))).toBe(true);
  });

  it("wake every: a preset sends report_s", async () => {
    const calls = mockApi({
      [`GET /api/nodes/${potView.id}`]: potView,
      [`PATCH /api/nodes/${potView.id}`]: { ...potView, report_s: 21600 },
      "GET /api/settings": { timezone: "UTC" },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "6 h" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ report_s: 21600 }));
  });

  it("shows bad messages and clears them", async () => {
    const calls = mockApi({
      [`GET /api/nodes/${potView.id}`]: potView,
      [`POST /api/nodes/${potView.id}/bad/clear`]: { ...potView, bad: { count: 0, last: null } },
      "GET /api/settings": { timezone: "UTC" },
    });
    open();
    const box = await screen.findByRole("region", { name: N.badTitle(12) });
    expect(box).toHaveTextContent("e/soil_moisture/state");
    expect(box).toHaveTextContent("val: expected number, received string");
    await userEvent.click(within(box).getByRole("button", { name: N.clear }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/bad/clear"))).toBe(true));
  });

  it("adopt wizard: names node, quick-fills bindings from system and posts /adopt", async () => {
    const view = {
      ...potView,
      ...waiting,
      power: "usb" as const,
      report_s: null,
      entities: [{ ...potView.entities[0]!, id: "ph", class: "ph", unit: null, bound: false }],
      config: null,
      bad: { count: 0, last: null },
      events: [],
    };
    const calls = mockApi({
      [`GET /api/nodes/${waiting.id}`]: view,
      "GET /api/systems": systems,
      "GET /api/racks": [],
      "GET /api/notify": { push_ready: true, targets: [], push: { public_key: "", devices: [] } },
      [`POST /api/nodes/${waiting.id}/adopt`]: { ...view, status: "attached" },
      "GET /api/settings": { timezone: "UTC" },
    });
    open(waiting.id);
    await userEvent.click(await screen.findByRole("button", { name: "Set up node" }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.type(within(sheet).getByRole("textbox", { name: /Node name/ }), "Bucket node");
    await userEvent.click(within(sheet).getByRole("button", { name: "Next: Assign sensors" }));
    await userEvent.selectOptions(within(sheet).getByLabelText("Assign all sensors from one system"), systems[0]!.id);
    await userEvent.click(within(sheet).getByRole("button", { name: "Finish setup" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith("/adopt"))?.body).toEqual({
        name: "Bucket node",
        rack_id: null,
        bindings: [{ entity_id: "ph", target_type: "reservoir", target_id: "r1", role: "ph" }],
      }),
    );
  });

  it("?setup=1 (the list's Set up link) opens the setup sheet at once", async () => {
    mockApi({
      [`GET /api/nodes/${waiting.id}`]: {
        ...potView,
        ...waiting,
        power: "usb" as const,
        report_s: null,
        config: null,
        bad: { count: 0, last: null },
        events: [],
      },
      "GET /api/systems": systems,
      "GET /api/racks": [],
      "GET /api/notify": { push_ready: true, targets: [], push: { public_key: "", devices: [] } },
      "GET /api/settings": { timezone: "UTC" },
    });
    renderAt(<Node />, { path: "/nodes/:id", url: `/nodes/${waiting.id}?setup=1` });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("adopt wizard blocks binding a leak sensor until Urgent notifications are tested (WS-ALR-05)", async () => {
    const view = {
      ...potView,
      ...waiting,
      risky: true,
      power: "usb" as const,
      report_s: null,
      entities: [{ ...potView.entities[0]!, id: "leak_base", kind: "binary_sensor", class: "leak", bound: false }],
      config: null,
      bad: { count: 0, last: null },
      events: [],
    };
    mockApi({
      [`GET /api/nodes/${waiting.id}`]: view,
      "GET /api/systems": systems,
      "GET /api/racks": [],
      "GET /api/notify": { push_ready: false, targets: [], push: { public_key: "", devices: [] } },
      "GET /api/settings": { timezone: "UTC" },
    });
    open(waiting.id);
    await userEvent.click(await screen.findByRole("button", { name: "Set up node" }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.type(within(sheet).getByRole("textbox", { name: /Node name/ }), "Rack leak");
    await userEvent.click(within(sheet).getByRole("button", { name: "Next: Assign sensors" }));
    await userEvent.selectOptions(within(sheet).getByLabelText("Assign all sensors from one system"), systems[0]!.id);
    expect(await within(sheet).findByText(/tested Urgent notification channel/i)).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: /Save & check/ })).toBeDisabled();
  });

  it("opens the moisture probe's calibration when linked from a plant page", async () => {
    const view = {
      ...potView,
      liveness: "online" as const,
      entities: [{ ...potView.entities[0]!, id: "soil_moisture", class: "moisture", unit: "%", bound: true }],
    };
    mockApi({ [`GET /api/nodes/${potView.id}`]: view, "GET /api/settings": { timezone: "UTC" } });
    renderAt(<Node />, { path: "/nodes/:id", url: `/nodes/${potView.id}?calibrate=soil_moisture` });
    expect(await screen.findByRole("dialog")).toHaveTextContent(/Calibrate/);
  });

  it("calibrates a pH probe through start, 2-point capture and commit", async () => {
    const view = {
      ...potView,
      power: "usb" as const,
      liveness: "online" as const,
      entities: [{ ...potView.entities[0]!, id: "ph", class: "ph", unit: null, bound: true }],
    };
    const calls = mockApi({
      [`GET /api/nodes/${potView.id}`]: view,
      "GET /api/settings": { timezone: "UTC" },
      [`POST /api/nodes/${potView.id}/calibrate`]: {
        step: "commit",
        data: {},
        calibration: {
          id: "c1",
          node_id: potView.id,
          entity_id: "ph",
          time: "2026-12-02T12:00:00Z",
          points: [],
          slope_pct: 97.4,
          offset_mv: -1.8,
          k_factor: null,
        },
      },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Calibrate" }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.click(within(sheet).getByRole("button", { name: "Start calibration" }));
    await userEvent.click(await within(sheet).findByRole("button", { name: "Capture 7.00" }));
    await userEvent.click(await within(sheet).findByRole("button", { name: "Capture 4.01" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "Save to node" }));
    expect(await within(sheet).findByText(/97\.4 %/)).toBeInTheDocument();
    const steps = calls.filter((c) => c.path.endsWith("/calibrate")).map((c) => (c.body as { step: string }).step);
    expect(steps).toEqual(["start", "capture", "capture", "commit"]);
  });

  it("updates chemistry interval, TDS factor, status light and triggers Blink", async () => {
    const view = {
      ...potView,
      power: "usb" as const,
      liveness: "online" as const,
      entities: [
        { ...potView.entities[0]!, id: "ph", class: "ph", unit: null, bound: true },
        { ...potView.entities[0]!, id: "ec", class: "ec", unit: "mS/cm", bound: true },
      ],
    };
    const calls = mockApi({
      [`GET /api/nodes/${potView.id}`]: view,
      [`PATCH /api/nodes/${potView.id}`]: view,
      [`POST /api/nodes/${potView.id}/identify`]: { ok: true },
      [`POST /api/nodes/${potView.id}/test-light`]: { ok: true, state: "warn", color: "#f59e0b" },
      "GET /api/settings": { timezone: "UTC" },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Blink" }));
    await userEvent.click(await screen.findByRole("button", { name: "5 min" }));
    await userEvent.click(await screen.findByRole("button", { name: "0.7" }));
    await userEvent.click(await screen.findByRole("button", { name: "Warning" }));
    await waitFor(() => {
      expect(calls.some((c) => c.path.endsWith("/identify"))).toBe(true);
      expect(calls.some((c) => c.path.endsWith("/test-light"))).toBe(true);
      expect(calls.some((c) => c.method === "PATCH" && (c.body as { chem_s?: number }).chem_s === 300)).toBe(true);
      expect(calls.some((c) => c.method === "PATCH" && (c.body as { tds_factor?: number }).tds_factor === 0.7)).toBe(
        true,
      );
    });
  });

  it("remove asks first, then goes back to the list", async () => {
    const calls = mockApi({
      [`GET /api/nodes/${potView.id}`]: potView,
      [`DELETE /api/nodes/${potView.id}`]: undefined,
      "GET /api/settings": { timezone: "UTC" },
    });
    const { router } = open();
    await userEvent.click(await screen.findByRole("button", { name: N.remove }));
    await userEvent.click(await screen.findByRole("button", { name: N.removeConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/nodes"));
  });
});

describe("pot group", () => {
  const PG = strings.nodes.pot;
  const soilPot = {
    pot_type: "soil_pot" as const,
    template: { key: "soil_pot", name: "Soil pot", edited: false },
    ports: { a: "moisture" as const, b: "none" as const },
    trigger: { mode: "now" as const },
    button: "watered" as const,
    watch: { state: "watched" as const, reason: null, since: null },
    last_attention: "attention" as const,
  };
  const view = { ...potView, pot: soilPot };
  const templates = [{ ...BUILTIN_TEMPLATES.soil_pot }, { ...BUILTIN_TEMPLATES.hydroculture }, { ...ownTemplate }];

  it("shows the template, the chips, the hint and the light the node got", async () => {
    mockApi({ [`GET /api/nodes/${potView.id}`]: view, "GET /api/settings": { timezone: "UTC" } });
    open();
    const group = await screen.findByRole("region", { name: PG.group });
    expect(within(group).getByText("Soil pot")).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: PG.triggerNow })).toHaveAttribute("aria-pressed", "true");
    expect(within(group).getByRole("button", { name: "Watered" })).toHaveAttribute("aria-pressed", "true");
    expect(within(group).getByText(PG.buttonHint)).toBeInTheDocument();
    expect(screen.getByText(N.page.light(N.page.lightStates.attention))).toBeInTheDocument();
  });

  it("a chip tap saves the button and marks Edited", async () => {
    let cur: NodeView = view;
    const calls = mockApi({
      [`GET /api/nodes/${potView.id}`]: () => cur,
      "GET /api/settings": { timezone: "UTC" },
      [`PATCH /api/nodes/${potView.id}/pot`]: () => {
        cur = { ...view, pot: { ...soilPot, button: "fed", template: { ...soilPot.template, edited: true } } };
        return cur;
      },
    });
    open();
    const group = await screen.findByRole("region", { name: PG.group });
    expect(within(group).queryByText(PG.edited, { exact: false })).not.toBeInTheDocument();
    await userEvent.click(within(group).getByRole("button", { name: "Fed" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ button: "fed" }));
    expect(await within(group).findByText(/Edited/)).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: "Fed" })).toHaveAttribute("aria-pressed", "true");
  });

  it("an after-days trigger saves with its days", async () => {
    const calls = mockApi({
      [`GET /api/nodes/${potView.id}`]: view,
      "GET /api/settings": { timezone: "UTC" },
      [`PATCH /api/nodes/${potView.id}/pot`]: view,
    });
    open();
    const group = await screen.findByRole("region", { name: PG.group });
    await userEvent.click(within(group).getByRole("button", { name: PG.triggerAfter }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ trigger: { mode: "after_days", days: 2 } }),
    );
  });

  it("trigger off shows neither chip pressed, with the hint", async () => {
    mockApi({
      [`GET /api/nodes/${potView.id}`]: { ...view, pot: { ...soilPot, trigger: { mode: "off" } } },
      "GET /api/settings": { timezone: "UTC" },
    });
    open();
    const group = await screen.findByRole("region", { name: PG.group });
    expect(within(group).getByRole("button", { name: PG.triggerNow })).toHaveAttribute("aria-pressed", "false");
    expect(within(group).getByRole("button", { name: PG.triggerAfter })).toHaveAttribute("aria-pressed", "false");
    expect(within(group).getByText(PG.triggerOffHint)).toBeInTheDocument();
  });

  it("wake every sits in the group and saves at once", async () => {
    const calls = mockApi({
      [`GET /api/nodes/${potView.id}`]: view,
      "GET /api/settings": { timezone: "UTC" },
      [`PATCH /api/nodes/${potView.id}`]: view,
    });
    open();
    const group = await screen.findByRole("region", { name: PG.group });
    await userEvent.click(within(group).getByRole("button", { name: "6 h" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ report_s: 21600 }));
  });

  it("Apply a template lists only this pot type and applies", async () => {
    const calls = mockApi({
      [`GET /api/nodes/${potView.id}`]: view,
      "GET /api/settings": { timezone: "UTC" },
      "GET /api/node-templates": templates,
      "POST /api/node-templates/apply": { nodes: [view] },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: PG.applyLink }));
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText("Big terracotta")).toBeInTheDocument();
    expect(within(sheet).queryByText("Hydroculture")).not.toBeInTheDocument();
    expect(within(sheet).getByText(PG.applyHint)).toBeInTheDocument();
    await userEvent.click(within(sheet).getByText("Big terracotta"));
    await userEvent.click(within(sheet).getByRole("button", { name: PG.applyAction }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/api/node-templates/apply")?.body).toEqual({
        template: { id: OWN_TEMPLATE_ID },
        node_ids: [potView.id],
      }),
    );
  });

  it("Apply starts on the node's own template with a Current badge, and says when the list fails", async () => {
    mockApi({
      [`GET /api/nodes/${potView.id}`]: view,
      "GET /api/settings": { timezone: "UTC" },
      "GET /api/node-templates": templates,
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: PG.applyLink }));
    const sheet = await screen.findByRole("dialog");
    const group = await within(sheet).findByRole("radiogroup", { name: PG.applyTitle });
    expect(within(group).getByRole("radio", { name: /Soil pot/ })).toHaveAttribute("aria-checked", "true");
    expect(within(group).getByRole("radio", { name: /Big terracotta/ })).toHaveAttribute("aria-checked", "false");
    expect(within(group).getByText(PG.current)).toBeInTheDocument();
    // It is the template in use and unedited: nothing to apply until another one is picked.
    expect(within(sheet).getByRole("button", { name: PG.applyAction })).toBeDisabled();
  });

  it("Apply shows an error when the templates don't load", async () => {
    mockApi({
      [`GET /api/nodes/${potView.id}`]: view,
      "GET /api/settings": { timezone: "UTC" },
      "GET /api/node-templates": httpError(500, "Could not load", "internal"),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: PG.applyLink }));
    expect(await within(await screen.findByRole("dialog")).findByRole("alert")).toBeInTheDocument();
  });

  it("Save as template sends this node's settings under a name", async () => {
    const calls = mockApi({
      [`GET /api/nodes/${potView.id}`]: view,
      "GET /api/settings": { timezone: "UTC" },
      "POST /api/node-templates": ownTemplate,
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: PG.saveLink }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.type(within(sheet).getByRole("textbox", { name: strings.nodes.templates.name }), "Windowsill");
    await userEvent.click(within(sheet).getByRole("button", { name: strings.nodes.templates.save }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toBeDefined());
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({
      name: "Windowsill",
      pot_type: "soil_pot",
      ports: { a: "moisture", b: "none" },
      trigger: { mode: "now" },
      button: "watered",
      report_s: 3600,
    });
  });

  it("a usb node has no Pot group", async () => {
    mockApi({
      [`GET /api/nodes/${potView.id}`]: { ...potView, power: "usb", pot: null },
      "GET /api/settings": { timezone: "UTC" },
    });
    open();
    await screen.findByRole("heading", { name: "Monstera pot" });
    expect(screen.queryByRole("region", { name: PG.group })).not.toBeInTheDocument();
  });
});

describe("node photos", () => {
  const photo = {
    id: "p1",
    owner_type: "node",
    owner_id: potView.id,
    thumb_url: "/api/photos/p1/thumb",
    full_url: "/api/photos/p1/full",
    caption: "Wiring",
    taken_at: "2026-11-24T10:00:00Z",
    moved_from: null,
  };
  const routes = (view: unknown, list: unknown, extra: Record<string, unknown> = {}) => {
    const searches: string[] = [];
    mockApi({
      [`GET /api/nodes/${potView.id}`]: view,
      "GET /api/settings": { timezone: "UTC" },
      "GET /api/photos": (_b: unknown, url: URL) => {
        searches.push(url.search);
        return list;
      },
      ...extra,
    });
    open();
    return searches;
  };

  it("the strip is there before the first photo, with a way to add one", async () => {
    const searches = routes(potView, []);
    const section = await screen.findByRole("region", { name: strings.photos.title });
    expect(await within(section).findByText(strings.photos.empty)).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: strings.photos.add })).toBeInTheDocument();
    expect(searches[0]).toBe(`?owner_type=node&owner_id=${potView.id}`);
  });

  it("shows the node's photos with no See all", async () => {
    routes(potView, [photo]);
    const section = await screen.findByRole("region", { name: strings.photos.title });
    expect(await within(section).findByRole("button", { name: "Wiring" })).toBeInTheDocument();
    expect(within(section).queryByRole("link")).toBeNull();
  });

  it("adding one uploads it for this node", async () => {
    const user = userEvent.setup();
    routes(potView, [], { "POST /api/photos": { id: "new" } });
    const section = await screen.findByRole("region", { name: strings.photos.title });
    await user.click(within(section).getByRole("button", { name: strings.photos.add }));
    const sheet = await screen.findByRole("dialog", { name: strings.photo.title });
    await user.upload(
      within(sheet).getByLabelText(strings.photo.choose),
      new File(["x"], "node.jpg", { type: "image/jpeg" }),
    );
    await user.click(within(sheet).getByRole("button", { name: strings.photo.upload }));
    const posted = () =>
      vi.mocked(fetch).mock.calls.find(([u, init]) => String(u).endsWith("/api/photos") && init?.method === "POST");
    await waitFor(() => expect(posted()).toBeDefined());
    const form = posted()![1]!.body as FormData;
    expect(form.get("owner_type")).toBe("node");
    expect(form.get("owner_id")).toBe(potView.id);
  });

  it("a removed node keeps its photos, with no way to add one", async () => {
    routes({ ...potView, status: "removed" }, [photo]);
    const section = await screen.findByRole("region", { name: strings.photos.title });
    expect(await within(section).findByRole("button", { name: "Wiring" })).toBeInTheDocument();
    expect(within(section).queryByRole("button", { name: strings.photos.add })).toBeNull();
  });

  it("a removed node without photos has no strip", async () => {
    const searches = routes({ ...potView, status: "removed" }, []);
    await screen.findByRole("heading", { name: "Monstera pot" });
    await waitFor(() => expect(searches.length).toBe(1));
    expect(screen.queryByRole("region", { name: strings.photos.title })).toBeNull();
  });
});
