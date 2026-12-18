import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { external, login, sensor } from "./externalFixtures";
import { mockApi, renderAt } from "./render";

const X = strings.external;
const open = () => renderAt(<Settings section="devices" />, { path: "/settings/devices", url: "/settings/devices" });
const base = { "GET /api/notify": { push: { devices: [] } }, "GET /api/settings": { timezone: "UTC" } };
const area = { id: "44444444-4444-4444-8444-444444444444", name: "Windowsill", location_id: "loc" };
const places = {
  "GET /api/locations": [{ id: "loc", name: "Kitchen" }],
  "GET /api/areas": [area],
  "GET /api/systems": [],
  "GET /api/vessels": [],
  "GET /api/plants": [],
  "GET /api/equipment": [],
};
const message = {
  topic: "zigbee2mqtt/Windowsill sensor",
  message: {
    received_at: new Date().toISOString(),
    retained: false,
    size: 60,
    text: '{"illuminance":1204,"battery":96}',
    json: true,
    values: [
      { path: "illuminance", value: 1204, metric: "lux" },
      { path: "battery", value: 96, metric: null },
    ],
  },
};

describe("Add device", () => {
  it("listens, picks a value, places it and saves the whole list", async () => {
    const calls = mockApi({
      ...base,
      ...places,
      "GET /api/external": external({ devices: [] }),
      "POST /api/external/peek": message,
      "POST /api/external/preview": { raw: "1204", value: 1204, unit: "lx", error: null },
      "POST /api/external/devices": sensor,
    });
    open();
    await userEvent.click((await screen.findAllByRole("button", { name: X.page.addDevice }))[0]!);
    const dialog = await screen.findByRole("dialog", { name: X.device.addTitle });
    await userEvent.type(within(dialog).getByLabelText(new RegExp(`^${X.device.name}`)), "Windowsill sensor");
    await userEvent.type(
      within(dialog).getByLabelText(new RegExp(`^${X.device.topic}`)),
      "zigbee2mqtt/Windowsill sensor",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: X.device.listen }));
    expect(await within(dialog).findByText(message.message.text)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: X.device.addLabel("illuminance") }));
    const reading = await screen.findByRole("dialog", { name: X.metrics.lux });
    await userEvent.selectOptions(within(reading).getByLabelText(X.reading.where), `area:${area.id}`);
    expect(await within(reading).findByText("1,204 lx")).toBeInTheDocument();
    // Light has no limits to set.
    expect(within(reading).queryByText(X.reading.limitsFold)).toBeNull();
    // A reading not added yet has nothing to remove: closing the sheet drops it.
    expect(within(reading).queryByRole("button", { name: X.reading.remove })).toBeNull();
    await userEvent.click(within(reading).getByRole("button", { name: X.reading.done }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: X.metrics.lux })).toBeNull());
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: X.device.save }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path === "/api/external/devices")).toBe(true),
    );
    const body = calls.find((c) => c.path === "/api/external/devices")!.body as { readings: unknown[]; topic: string };
    expect(body.topic).toBe("zigbee2mqtt/Windowsill sensor");
    expect(body.readings).toEqual([
      expect.objectContaining({ path: "illuminance", metric: "lux", target_type: "area", target_id: area.id }),
    ]);
  });

  it("says when nothing came and when the topic belongs to Rhizel", async () => {
    mockApi({
      ...base,
      ...places,
      "GET /api/external": external({ devices: [] }),
      "POST /api/external/peek": { topic: "x/y", message: null },
    });
    open();
    await userEvent.click((await screen.findAllByRole("button", { name: X.page.addDevice }))[0]!);
    const dialog = await screen.findByRole("dialog");
    const topic = within(dialog).getByLabelText(new RegExp(`^${X.device.topic}`));
    await userEvent.type(topic, "rhizel/node");
    expect(within(dialog).getByText(/belong to Rhizel's own nodes/)).toBeInTheDocument();
    await userEvent.clear(topic);
    await userEvent.type(topic, "other/thing");
    expect(within(dialog).getByText(X.device.noLogin("other/thing"))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: X.device.listen }));
    expect(await within(dialog).findByText(new RegExp(X.device.nothingYet))).toBeInTheDocument();
  });

  it("asks to listen before the first message, without saying the device has no readings", async () => {
    mockApi({ ...base, ...places, "GET /api/external": external() });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Windowsill sensor" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(X.device.notListened)).toBeInTheDocument();
    expect(within(dialog).queryByText(X.device.noReadings)).toBeNull();
  });

  it("asks once before deleting", async () => {
    const calls = mockApi({
      ...base,
      ...places,
      "GET /api/external": external(),
      [`DELETE /api/external/devices/${sensor.id}`]: undefined,
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Windowsill sensor" }));
    const dialog = await screen.findByRole("dialog");
    // Only Save sits in the footer; Delete is a quiet link at the end of the form.
    const foot = dialog.querySelector(".sheet-foot")!;
    expect(
      within(foot as HTMLElement)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual([X.device.save]);
    await userEvent.click(within(dialog).getByRole("button", { name: X.device.delete }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await userEvent.click(within(dialog).getByRole("button", { name: X.device.deleteConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
  });
});

describe("Broker logins", () => {
  it("shows the password once, and not again", async () => {
    mockApi({
      ...base,
      "GET /api/external": external({ logins: [] }),
      "POST /api/external/logins": { login, password: "s3cret-pass" },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: X.page.addLogin, hidden: false }));
    const dialog = await screen.findByRole("dialog", { name: X.login.addTitle });
    await userEvent.type(within(dialog).getByLabelText(new RegExp(`^${X.login.name}`)), "Zigbee2MQTT");
    await userEvent.type(within(dialog).getByLabelText(X.login.prefixLabel(1)), "zigbee2mqtt");
    await userEvent.click(within(dialog).getByRole("button", { name: X.login.make }));
    expect(await screen.findByText("s3cret-pass")).toBeInTheDocument();
    expect(screen.getByText(X.login.shownOnce)).toBeInTheDocument();
    // Closing before copying asks first.
    await userEvent.click(screen.getAllByRole("button", { name: X.login.done })[0]!);
    expect(screen.getByRole("button", { name: X.login.closeAnyway })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: X.login.closeAnyway }));
    await waitFor(() => expect(screen.queryByText("s3cret-pass")).toBeNull());
  });

  it("asks before a new password and before deleting", async () => {
    const calls = mockApi({
      ...base,
      "GET /api/external": external(),
      [`POST /api/external/logins/${login.id}/password`]: { password: "fresh-pass" },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Zigbee2MQTT" }));
    const dialog = await screen.findByRole("dialog", { name: "Zigbee2MQTT" });
    await userEvent.click(within(dialog).getByRole("button", { name: new RegExp(X.login.newPassword) }));
    expect(calls.some((c) => c.path.endsWith("/password"))).toBe(false);
    await userEvent.click(within(dialog).getByRole("button", { name: X.login.newPasswordConfirm }));
    expect(await screen.findByText("fresh-pass")).toBeInTheDocument();
  });

  it("asks to take over a login another Rhizel holds", async () => {
    const calls = mockApi({
      ...base,
      "GET /api/external": external({ logins: [{ ...login, needs_password: true, held_elsewhere: true }] }),
      [`POST /api/external/logins/${login.id}/password`]: { password: "taken-pass" },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Zigbee2MQTT" }));
    const dialog = await screen.findByRole("dialog", { name: "Zigbee2MQTT" });
    await userEvent.click(within(dialog).getByRole("button", { name: new RegExp(X.login.newPassword) }));
    await userEvent.click(within(dialog).getByRole("button", { name: X.login.takeOverConfirm }));
    expect(await screen.findByText("taken-pass")).toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith("/password"))!.body).toEqual({ take_over: true });
  });
});
