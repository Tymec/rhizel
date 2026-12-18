import type { ExtBrowseView } from "@rhizel/shared";
import { parseExtPayload } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { leavesPayload } from "../src/components/external/TopicBrowser";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { external, login, sensor } from "./externalFixtures";
import { httpError, mockApi, renderAt } from "./render";

const X = strings.external;
const B = X.browse;
const open = () => renderAt(<Settings section="devices" />, { path: "/settings/devices", url: "/settings/devices" });
const base = { "GET /api/notify": { push: { devices: [] } }, "GET /api/settings": { timezone: "UTC" } };
const places = {
  "GET /api/locations": [{ id: "loc", name: "Kitchen" }],
  "GET /api/areas": [],
  "GET /api/systems": [],
  "GET /api/vessels": [],
  "GET /api/plants": [],
  "GET /api/equipment": [],
};

const heard: ExtBrowseView = {
  prefixes: ["zigbee2mqtt"],
  topics: [
    {
      topic: "zigbee2mqtt/Balcony sensor",
      last_at: new Date().toISOString(),
      retained: true,
      size: 80,
      json: true,
      values: [
        { path: "temperature", value: 21.4, metric: "air_c" },
        { path: "humidity", value: 48, metric: "rh" },
        { path: "battery", value: 96, metric: null },
        { path: "update.state", value: "idle", metric: null },
      ],
      device_id: null,
      device_name: null,
    },
    {
      topic: "zigbee2mqtt/Windowsill sensor",
      last_at: new Date().toISOString(),
      retained: false,
      size: 40,
      json: true,
      values: [{ path: "illuminance", value: 1204, metric: "lux" }],
      device_id: sensor.id,
      device_name: sensor.name,
    },
  ],
  truncated: false,
};

async function addDevice() {
  open();
  await userEvent.click((await screen.findAllByRole("button", { name: X.page.addDevice }))[0]!);
  const dialog = await screen.findByRole("dialog", { name: X.device.addTitle });
  await userEvent.click(within(dialog).getByRole("button", { name: X.device.browse }));
  return { dialog, browser: await screen.findByRole("dialog", { name: B.title }) };
}

describe("Browse topics", () => {
  it("lists what a login's prefixes publish, marks a mapped topic and fills the one picked", async () => {
    const calls = mockApi({
      ...base,
      ...places,
      "GET /api/external": external(),
      "POST /api/external/browse": heard,
      "POST /api/external/preview": { raw: "21.4", value: 21.4, unit: "°C", error: null },
    });
    const { dialog, browser } = await addDevice();
    expect(within(browser).getByRole("button", { name: login.name })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(browser).getByRole("button", { name: B.listen }));
    const list = await within(browser).findByRole("list", { name: B.topicsLabel });
    expect(calls.find((c) => c.path === "/api/external/browse")?.body).toEqual({ login_id: login.id, wait_s: 10 });
    expect(within(browser).getByText(B.heard(2))).toBeInTheDocument();
    // Already read by a device: named, and not pickable (a topic belongs to one device).
    const taken = within(list).getByRole("button", { name: `zigbee2mqtt/Windowsill sensor, ${B.readBy(sensor.name)}` });
    expect(taken).toBeDisabled();
    expect(taken).toHaveTextContent(B.readBy(sensor.name));
    const free = within(list).getByRole("button", { name: B.pickLabel("zigbee2mqtt/Balcony sensor") });
    expect(free).toHaveTextContent("temperature 21.4 · humidity 48 · battery 96 · 4 values");
    await userEvent.click(free);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: B.title })).toBeNull());
    expect(within(dialog).getByLabelText(new RegExp(`^${X.device.topic}`))).toHaveValue("zigbee2mqtt/Balcony sensor");
    expect(within(dialog).getByText(X.device.browsedNote)).toBeInTheDocument();
    // The values heard can be picked at once; the preview reads them from the browsed values.
    await userEvent.click(within(dialog).getByRole("button", { name: X.device.addLabel("temperature") }));
    await screen.findByRole("dialog", { name: X.metrics.air_c });
    await waitFor(() => expect(calls.some((c) => c.path === "/api/external/preview")).toBe(true));
    const preview = calls.find((c) => c.path === "/api/external/preview")!.body as { payload?: string };
    expect(JSON.parse(preview.payload!)).toMatchObject({ temperature: 21.4, humidity: 48 });
  });

  it("listens under a prefix typed in, and checks it first", async () => {
    const calls = mockApi({
      ...base,
      ...places,
      "GET /api/external": external({ logins: [] }),
      "POST /api/external/browse": { prefixes: ["tele"], topics: [], truncated: false },
    });
    const { browser } = await addDevice();
    const field = within(browser).getByLabelText(new RegExp(`^${B.prefix}`));
    await userEvent.type(field, "rhizel");
    expect(within(browser).getByRole("button", { name: B.listen })).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.type(field, "tele");
    await userEvent.click(within(browser).getByRole("button", { name: B.listen }));
    expect(await within(browser).findByText(B.nothing, { exact: false })).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/api/external/browse")?.body).toEqual({ prefix: "tele", wait_s: 10 });
    expect(within(browser).getByRole("button", { name: B.listenAgain })).toBeEnabled();
  });

  it("says when more topics were heard than listed", async () => {
    mockApi({
      ...base,
      ...places,
      "GET /api/external": external(),
      "POST /api/external/browse": { ...heard, truncated: true },
    });
    const { browser } = await addDevice();
    await userEvent.click(within(browser).getByRole("button", { name: B.listen }));
    expect(await within(browser).findByText(B.truncated)).toBeInTheDocument();
  });

  it.each([
    [429, B.busy],
    [503, B.noBroker],
    [404, B.loginGone],
  ])("says what went wrong on %i", async (status, text) => {
    mockApi({
      ...base,
      ...places,
      "GET /api/external": external(),
      "POST /api/external/browse": httpError(status, "no", "x"),
    });
    const { browser } = await addDevice();
    await userEvent.click(within(browser).getByRole("button", { name: B.listen }));
    expect(await within(browser).findByRole("alert")).toHaveTextContent(text);
  });
});

describe("leavesPayload", () => {
  it("rebuilds a message the same paths read back from", () => {
    const text = leavesPayload([
      { path: "ENERGY.Power", value: 41, metric: "watts" },
      { path: "switch[1].on", value: true, metric: "on" },
      { path: '["odd key"]', value: "x", metric: null },
    ]);
    expect(parseExtPayload(text).doc).toEqual({ ENERGY: { Power: 41 }, switch: [null, { on: true }], "odd key": "x" });
  });

  it("keeps a bare value as the message itself", () => {
    expect(leavesPayload([{ path: "", value: 23.5, metric: "air_c" }])).toBe("23.5");
    expect(leavesPayload([{ path: "", value: "ON", metric: "on" }])).toBe("ON");
  });
});
