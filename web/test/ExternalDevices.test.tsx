import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { external, login, sensor } from "./externalFixtures";
import { mockApi, renderAt } from "./render";

const P = strings.external.page;
const open = () => renderAt(<Settings section="devices" />, { path: "/settings/devices", url: "/settings/devices" });
const base = { "GET /api/notify": { push: { devices: [] } }, "GET /api/settings": { timezone: "UTC" } };

describe("Settings › External devices", () => {
  it("lists devices with status and logins", async () => {
    const quiet = {
      ...sensor,
      id: "a",
      name: "Old sensor",
      status: "stale" as const,
      last_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
    };
    const never = { ...sensor, id: "b", name: "New sensor", status: "never" as const, last_at: null, readings: [] };
    const off = { ...sensor, id: "c", name: "Paused", status: "off" as const, enabled: false };
    const bad = { ...sensor, id: "d", name: "Odd one", bad_count: 3, last_error: "No value at ENERGY.Power" };
    mockApi({
      ...base,
      "GET /api/external": external({
        devices: [sensor, quiet, never, off, bad],
        logins: [login, { ...login, id: "e", name: "Needy", needs_password: true }],
      }),
    });
    open();
    const row = await screen.findByRole("button", { name: "Windowsill sensor" });
    expect(row).toHaveTextContent("2 min ago");
    expect(row).toHaveTextContent("Light · Windowsill");
    expect(screen.getByRole("button", { name: "Old sensor" })).toHaveTextContent("Quiet for 3 h");
    expect(screen.getByRole("button", { name: "New sensor" })).toHaveTextContent(P.status.never);
    expect(screen.getByRole("button", { name: "Paused" })).toHaveTextContent(P.status.off);
    expect(screen.getByRole("button", { name: "Odd one" })).toHaveTextContent(P.couldntRead(3));
    expect(screen.getByRole("button", { name: "Zigbee2MQTT" })).toHaveTextContent("zigbee2mqtt/#");
    expect(screen.getByRole("button", { name: "Needy" })).toHaveTextContent(P.needsPassword);
    expect(screen.getByText(P.footnote)).toBeInTheDocument();
  });

  it("explains an empty page, first the login and then the device", async () => {
    mockApi({ ...base, "GET /api/external": external({ devices: [], logins: [] }) });
    const view = open();
    const box = await screen.findByTestId("no-devices");
    expect(box).toHaveTextContent(P.noDevices);
    expect(within(box).getByRole("button", { name: P.addLogin })).toBeInTheDocument();
    view.unmount();
    mockApi({ ...base, "GET /api/external": external({ devices: [] }) });
    open();
    expect(await screen.findByText(P.noDevicesWithLogin)).toBeInTheDocument();
  });

  it("says when there is no broker", async () => {
    mockApi({
      ...base,
      "GET /api/external": external({ broker: { configured: false, connected: false, host: null, port: null } }),
    });
    open();
    expect(await screen.findByText(P.noBrokerTitle)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: P.howToSetUp })).toBeInTheDocument();
  });

  it("warns while the broker is down", async () => {
    mockApi({
      ...base,
      "GET /api/external": external({
        broker: { configured: true, connected: false, host: "broker.example", port: 1883 },
      }),
    });
    open();
    expect(await screen.findByText(P.brokerDown)).toBeInTheDocument();
  });

  it("is a link in Settings", async () => {
    mockApi({ ...base, "GET /api/external": external() });
    renderAt(<Settings />, { path: "/settings", url: "/settings" });
    expect(await screen.findByRole("link", { name: /External devices/ })).toHaveAttribute("href", "/settings/devices");
  });

  it("opens a device and a login", async () => {
    mockApi({ ...base, "GET /api/external": external() });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Windowsill sensor" }));
    expect(await screen.findByRole("dialog", { name: "Windowsill sensor" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Zigbee2MQTT" }));
    expect(await screen.findByRole("dialog", { name: "Zigbee2MQTT" })).toBeInTheDocument();
  });
});
