import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImprovEvent, ImprovTransport } from "../src/nodes/improv";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { waiting } from "./nodeFixtures";
import { httpError, mockApi, renderAt } from "./render";

const N = strings.nodes;
const A = strings.nodes.add;
const ID = "rz-unit-a1b2c3";

const connect = vi.hoisted(() => ({ ble: true, sent: [] as { cmd: number; strings: string[] }[] }));
vi.mock("../src/nodes/connect", () => ({
  hasBluetooth: () => connect.ble,
  hasSerial: () => false,
  openSerial: async () => {
    throw new Error("no serial");
  },
  openBluetooth: async (): Promise<ImprovTransport> => {
    let emit: (e: ImprovEvent) => void = () => {};
    return {
      onEvent: (cb) => {
        emit = cb;
        return () => {};
      },
      readState: async () => 2,
      close: async () => {},
      sendRpc: async (cmd, s) => {
        connect.sent.push({ cmd, strings: s });
        queueMicrotask(() => {
          if (cmd === 0x03) emit({ type: "result", command: 3, strings: ["Rhizel", "0.1.0", "esp32-s3", ID] });
          else if (cmd === 0xe0) emit({ type: "result", command: 0xe0, strings: [] });
          else if (cmd === 0x01) emit({ type: "state", state: 4 });
        });
      },
    };
  },
}));

const broker = { configured: true, host: "192.168.20.5", port: 1883, tz: "UTC0" };
const created = { node: waiting, password: "K7QM-4XHT", setup_code: "rz1:192.168.20.5:1883:K7QM-4XHT" };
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
];
const open = () => renderAt(<Settings section="nodes" />, { path: "/settings/nodes", url: "/settings/nodes" });

beforeEach(() => {
  connect.ble = true;
  connect.sent = [];
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("Add a node", () => {
  it("over Bluetooth: finds the node, sends the broker login and Wi-Fi, waits for it, then attaches it", async () => {
    const calls = mockApi({
      "GET /api/nodes/broker": broker,
      "GET /api/nodes": [],
      "GET /api/settings": { timezone: "UTC" },
      "POST /api/nodes": created,
      // The node's first message arrives just as the app asks.
      [`GET /api/nodes/${ID}`]: () => ({
        ...waiting,
        last_seen_at: new Date().toISOString(),
        entities: [],
        power: "usb",
        report_s: null,
        fw: null,
        hw: null,
        battery_volts: null,
        config: null,
        events: [],
        bad: { count: 0, last: null },
        risky: false,
      }),
      "GET /api/systems": systems,
      [`POST /api/nodes/${ID}/attach`]: { ...waiting, status: "attached" },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: A.button }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.click(within(sheet).getByRole("button", { name: A.find }));
    expect(await within(sheet).findByText(ID)).toBeInTheDocument();
    await userEvent.type(within(sheet).getByRole("textbox", { name: A.ssid }), "Garden-IoT");
    await userEvent.type(within(sheet).getByLabelText(A.wifiPassword), "secret");
    await userEvent.click(within(sheet).getByRole("button", { name: A.connect }));
    await userEvent.click(await within(sheet).findByRole("radio", { name: /Pepper bucket/ }));
    await userEvent.click(within(sheet).getByRole("button", { name: A.done }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith("/attach"))?.body).toEqual({ system_id: systems[0]!.id }),
    );
    expect(calls.find((c) => c.method === "POST" && c.path === "/api/nodes")?.body).toEqual({ id: ID });
    expect(connect.sent).toEqual([
      { cmd: 0x03, strings: [] },
      { cmd: 0xe0, strings: ["192.168.20.5", "1883", ID, "K7QM-4XHT", "UTC0"] },
      { cmd: 0x01, strings: ["Garden-IoT", "secret"] },
    ]);
    expect(localStorage.getItem("rhizel.wifi_ssid")).toBe("Garden-IoT");
    expect(JSON.stringify(localStorage)).not.toContain("secret");
  });

  it("a node seen long ago (added again after removing) isn't taken as online until it really connects", async () => {
    const calls = mockApi({
      "GET /api/nodes/broker": broker,
      "GET /api/nodes": [],
      "GET /api/settings": { timezone: "UTC" },
      "POST /api/nodes": created,
      [`GET /api/nodes/${ID}`]: {
        ...waiting,
        last_seen_at: "2026-01-01T00:00:00Z",
        entities: [],
        power: "usb",
        report_s: null,
        fw: null,
        hw: null,
        battery_volts: null,
        config: null,
        events: [],
        bad: { count: 0, last: null },
        risky: false,
      },
    });
    const { unmount } = open();
    await userEvent.click(await screen.findByRole("button", { name: A.button }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.click(within(sheet).getByRole("button", { name: A.find }));
    await userEvent.type(await within(sheet).findByRole("textbox", { name: A.ssid }), "Garden-IoT");
    await userEvent.click(within(sheet).getByRole("button", { name: A.connect }));
    await waitFor(() => expect(calls.filter((c) => c.path === `/api/nodes/${ID}`).length).toBeGreaterThan(0));
    expect(within(sheet).queryByText(A.whereTitle)).toBeNull();
    expect(within(sheet).getByText(A.progress.waiting)).toBeInTheDocument();
    // Closing stops the waiting.
    unmount();
    const polls = calls.filter((c) => c.path === `/api/nodes/${ID}`).length;
    await new Promise((r) => setTimeout(r, 2500));
    expect(calls.filter((c) => c.path === `/api/nodes/${ID}`).length).toBe(polls);
  });

  it("without Bluetooth: the setup code, its QR and the password part, shown once", async () => {
    connect.ble = false;
    const calls = mockApi({
      "GET /api/nodes/broker": broker,
      "GET /api/nodes": [],
      "GET /api/settings": { timezone: "UTC" },
      "POST /api/nodes": created,
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: A.button }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.type(within(sheet).getByRole("textbox", { name: A.nodeId }), ID);
    await userEvent.click(within(sheet).getByRole("button", { name: A.makeCode }));
    expect(await within(sheet).findByText("rz1:192.168.20.5:1883:K7QM-4XHT")).toBeInTheDocument();
    expect(within(sheet).getByText("K7QM-4XHT")).toBeInTheDocument();
    expect(within(sheet).getByRole("img", { name: A.qr })).toBeInTheDocument();
    expect(within(sheet).getByText(A.onceOnly)).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ id: ID });
  });

  it("a node that's already added gets a new password instead", async () => {
    connect.ble = false;
    mockApi({
      "GET /api/nodes/broker": broker,
      "GET /api/nodes": [],
      "GET /api/settings": { timezone: "UTC" },
      "POST /api/nodes": httpError(409, "This node is already added"),
      [`POST /api/nodes/${ID}/password`]: created,
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: A.button }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.type(within(sheet).getByRole("textbox", { name: A.nodeId }), ID);
    await userEvent.click(within(sheet).getByRole("button", { name: A.makeCode }));
    expect(await within(sheet).findByText("K7QM-4XHT")).toBeInTheDocument();
  });

  it("is off without a broker", async () => {
    mockApi({ "GET /api/nodes/broker": { ...broker, configured: false }, "GET /api/nodes": [waiting] });
    open();
    await screen.findByText(N.noBroker);
    expect(screen.queryByRole("button", { name: A.button })).toBeNull();
  });
});
