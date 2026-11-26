import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Node } from "../src/pages/Node";
import { strings } from "../src/strings";
import { potView, waiting } from "./nodeFixtures";
import { mockApi, renderAt } from "./render";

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
  vi.unstubAllGlobals();
});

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
    expect(within(sensors).getByText(/leaf_wetness/)).toBeInTheDocument();
    expect(screen.getByText(N.events.config_applied!)).toBeInTheDocument();
    expect(screen.getByText("Firmware 0.3.1 · esp32-s3-mini-1")).toBeInTheDocument();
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

  it("attach: systems without water are greyed for a unit node; attaching sends the system and name", async () => {
    const view = {
      ...potView,
      ...waiting,
      power: "usb" as const,
      report_s: null,
      entities: [{ ...potView.entities[0]!, id: "ph", class: "ph", unit: null }],
      config: null,
      bad: { count: 0, last: null },
      events: [],
    };
    const calls = mockApi({
      [`GET /api/nodes/${waiting.id}`]: view,
      "GET /api/systems": systems,
      [`POST /api/nodes/${waiting.id}/attach`]: { ...view, status: "attached" },
      "GET /api/settings": { timezone: "UTC" },
    });
    open(waiting.id);
    await userEvent.click(await screen.findByRole("button", { name: N.attach }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("radio", { name: /Monstera/ })).toBeDisabled();
    await userEvent.click(within(sheet).getByRole("radio", { name: /Pepper bucket/ }));
    await userEvent.type(within(sheet).getByRole("textbox", { name: N.name }), "Bucket node");
    await userEvent.click(within(sheet).getByRole("button", { name: N.attachConfirm }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith("/attach"))?.body).toEqual({
        system_id: systems[0]!.id,
        name: "Bucket node",
      }),
    );
  });

  it("a node with a leak sensor can't be attached here", async () => {
    mockApi({
      [`GET /api/nodes/${potView.id}`]: { ...potView, risky: true, status: "waiting", system: null },
      "GET /api/settings": { timezone: "UTC" },
    });
    open();
    expect(await screen.findByText(N.risky)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: N.attach })).toBeNull();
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
