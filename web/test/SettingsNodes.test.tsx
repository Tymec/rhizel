import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { pot, templateList } from "./nodeFixtures";
import { mockApi, renderAt } from "./render";

const N = strings.nodes;
const open = (tab?: string) =>
  renderAt(<Settings section="nodes" />, {
    path: "/settings/nodes",
    url: tab ? `/settings/nodes?tab=${tab}` : "/settings/nodes",
  });
const api = () =>
  mockApi({
    "GET /api/nodes/broker": { configured: true, host: "192.0.2.10", port: 1883 },
    "GET /api/nodes": [pot],
    "GET /api/node-templates": templateList,
    "GET /api/settings": { timezone: "UTC", suggest_dry_levels: true },
    "PATCH /api/settings": { suggest_dry_levels: false },
  });

describe("Settings › Nodes tabs", () => {
  it("tabs follow ?tab", async () => {
    api();
    open("templates");
    expect(await screen.findByRole("button", { name: N.tabs.templates })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("Big terracotta")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Monstera pot/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: N.tabs.defaults }));
    expect(await screen.findByRole("switch", { name: N.defaults.suggestSwitch })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: N.tabs.nodes }));
    expect(await screen.findByRole("link", { name: /Monstera pot/ })).toBeInTheDocument();
  });

  it("the + says Add node on Nodes, New template on Templates and is hidden on Defaults", async () => {
    api();
    open();
    expect(await screen.findByRole("button", { name: N.add.button })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: N.tabs.templates }));
    expect(await screen.findByRole("button", { name: N.templates.add })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: N.add.button })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: N.tabs.defaults }));
    await screen.findByRole("switch", { name: N.defaults.suggestSwitch });
    expect(screen.queryByRole("button", { name: N.templates.add })).toBeNull();
    expect(screen.queryByRole("button", { name: N.add.button })).toBeNull();
  });

  it("the switch saves suggest_dry_levels", async () => {
    const calls = api();
    open("defaults");
    const sw = await screen.findByRole("switch", { name: N.defaults.suggestSwitch });
    await userEvent.click(sw);
    expect(calls.find((c) => c.method === "PATCH" && c.path === "/api/settings")?.body).toEqual({
      suggest_dry_levels: false,
    });
    expect(screen.getByText(N.defaults.suggestNote)).toBeInTheDocument();
  });

  it("each tab has its summary in the intro row", async () => {
    api();
    open("templates");
    expect(await screen.findByText("5 templates · 1 of yours")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: N.tabs.defaults }));
    expect(await screen.findByText(N.defaults.intro)).toBeInTheDocument();
  });

  it("says just the count when none of the templates is the grower's", async () => {
    mockApi({
      "GET /api/nodes/broker": { configured: true, host: "192.0.2.10", port: 1883 },
      "GET /api/nodes": [pot],
      "GET /api/node-templates": templateList.filter((t) => t.builtin),
    });
    open("templates");
    expect(await screen.findByText("4 templates")).toBeInTheDocument();
  });
});
