import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { mockApi, renderAt } from "./render";

const D = strings.developer;
const sim = {
  id: "rz-unit-4f2a91",
  kind: "unit",
  running: true,
  entities: ["ph", "ec", "water_temp", "level_low", "level_critical"],
  overrides: { water_temp: { value: 50, until: Date.now() + 600_000 } },
  drift: {},
  offline_until: null,
};
const item = {
  id: sim.id,
  name: "Sim unit",
  role: "unit",
  simulated: true,
  status: "attached",
  liveness: "online",
  last_seen_at: null,
  next_wake_at: null,
  battery_pct: null,
  system: { id: "s1", name: "Test bucket" },
  login_missing: false,
};

describe("developer mode", () => {
  it("General has the switch; Settings lists Developer only while it's on", async () => {
    const calls = mockApi({
      "GET /api/settings": { timezone: "UTC", developer_mode: false },
      "PATCH /api/settings": { timezone: "UTC", developer_mode: true },
      "GET /api/notify": { push: { devices: [] } },
      "GET /api/about": { version: "dev", commit: null, release_check: false, latest: null },
    });
    renderAt(<Settings section="general" />, { path: "/settings/general", url: "/settings/general" });
    expect(screen.queryByRole("link", { name: /Developer/ })).toBeNull();
    await userEvent.click(await screen.findByRole("switch", { name: D.mode }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ developer_mode: true }));
  });

  it("Settings › Developer lists simulated nodes with their faults and adds new ones", async () => {
    const calls = mockApi({
      "GET /api/settings": { timezone: "UTC", developer_mode: true },
      "GET /api/notify": { push: { devices: [] } },
      "GET /api/feedback": [],
      "GET /api/dev/sims": [sim],
      "GET /api/nodes": [item],
      "POST /api/dev/sims": { ...sim, id: "rz-pot-c03b7e", kind: "pot" },
    });
    renderAt(<Settings section="developer" />, { path: "/settings/developer", url: "/settings/developer" });
    expect(await screen.findByText(strings.feedback.summary(0, 0))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Feedback/ })).toHaveAttribute("href", "/settings/developer/feedback");
    const row = await screen.findByRole("link", { name: /Sim unit/ });
    expect(row).toHaveTextContent(strings.nodes.simulated);
    expect(row).toHaveTextContent("water_temp = 50");
    await userEvent.selectOptions(screen.getByLabelText(D.potType), "kratky");
    await userEvent.click(screen.getByRole("button", { name: D.addPot }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({ kind: "pot", pot_type: "kratky" }),
    );
    expect(screen.getByText(/pnpm sim set/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: D.makeKey })).toHaveAttribute("href", "/settings/assistants");
  });

  it("removing a simulated node asks first", async () => {
    const calls = mockApi({
      "GET /api/settings": { timezone: "UTC", developer_mode: true },
      "GET /api/notify": { push: { devices: [] } },
      "GET /api/feedback": [],
      "GET /api/dev/sims": [sim],
      "GET /api/nodes": [item],
      [`DELETE /api/dev/sims/${sim.id}`]: undefined,
    });
    renderAt(<Settings section="developer" />, { path: "/settings/developer", url: "/settings/developer" });
    await userEvent.click(await screen.findByRole("button", { name: D.remove(sim.id) }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: D.removeConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
  });

  it("Assistants offers the dev scope only in developer mode", async () => {
    const calls = mockApi({
      "GET /api/settings": { timezone: "UTC", developer_mode: true },
      "GET /api/notify": { push: { devices: [] } },
      "GET /api/keys": [],
      "POST /api/keys": {
        id: "k",
        name: "laptop",
        prefix: "AbCdEfGh",
        scopes: ["dev"],
        created_at: "2026-11-25T00:00:00Z",
        last_used_at: null,
        revoked_at: null,
        token: "rz_x",
      },
    });
    renderAt(<Settings section="assistants" />, { path: "/settings/assistants", url: "/settings/assistants" });
    await userEvent.click(await screen.findByRole("button", { name: strings.assistants.newKey }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.type(within(sheet).getByRole("textbox"), "laptop");
    await userEvent.click(within(sheet).getByRole("button", { name: D.scopeDev }));
    await userEvent.click(within(sheet).getByRole("button", { name: strings.assistants.make }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({ name: "laptop", scopes: ["dev"] }),
    );
  });
});
