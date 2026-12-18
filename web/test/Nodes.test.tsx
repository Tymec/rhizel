import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { basil, pot, unit, waiting } from "./nodeFixtures";
import { mockApi, renderAt } from "./render";

const N = strings.nodes;
const open = () => renderAt(<Settings section="nodes" />, { path: "/settings/nodes", url: "/settings/nodes" });
const broker = { configured: true, host: "192.0.2.10", port: 1883 };

describe("Settings › Nodes", () => {
  it("is a section of Settings", async () => {
    mockApi({ "GET /api/notify": { push: { devices: [] } } });
    renderAt(<Settings />, { path: "/settings", url: "/settings" });
    // Under Extras while the extra is on (once the settings have answered).
    expect(await screen.findByRole("link", { name: /Sensor nodes/ })).toHaveAttribute("href", "/settings/nodes");
  });

  it("lists waiting and attached nodes with their status, battery and a login warning", async () => {
    mockApi({
      "GET /api/nodes/broker": broker,
      "GET /api/nodes": [waiting, unit, { ...pot, pot_type: "kratky" }, basil],
      "GET /api/settings": { timezone: "UTC" },
    });
    open();
    const waitingList = await screen.findByRole("region", { name: N.waitingN(1) });
    expect(within(waitingList).getByText(N.unnamed("Unit node"))).toBeInTheDocument();
    expect(within(waitingList).getByRole("link", { name: /Set up/ })).toHaveAttribute(
      "href",
      "/nodes/rz-unit-a1b2c3?setup=1",
    );
    const attached = screen.getByRole("region", { name: N.attachedN(3) });
    expect(within(attached).getByRole("link", { name: /Monstera pot/ })).toHaveTextContent("82 %");
    expect(within(attached).getByRole("link", { name: /Monstera pot/ })).toHaveTextContent(
      /Kratky · asleep · next wake 17:20/i,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(N.noLogin("Basil pot"));
  });

  it("says when the broker isn't set up", async () => {
    mockApi({ "GET /api/nodes/broker": { configured: false, host: null, port: 1883 }, "GET /api/nodes": [] });
    open();
    expect(await screen.findByText(N.noBroker)).toBeInTheDocument();
  });

  it("shows removed nodes only when asked", async () => {
    const removed = { ...unit, id: "rz-unit-0f0f0f", name: "Old bucket", status: "removed" as const };
    const calls = mockApi({
      "GET /api/nodes/broker": broker,
      "GET /api/nodes": (_b: unknown, url: URL) =>
        url.searchParams.get("removed") === "true" ? [unit, removed] : [unit],
      "GET /api/settings": { timezone: "UTC" },
    });
    open();
    await screen.findByRole("link", { name: /Pepper bucket/ });
    expect(screen.queryByText("Old bucket")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: N.showRemoved }));
    expect(await screen.findByText("Old bucket")).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/api/nodes")).toBe(true);
  });
});
