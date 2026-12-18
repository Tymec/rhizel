import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { System } from "../src/pages/System";
import { strings } from "../src/strings";
import { plant, ROOM, SYS_ID, species, system } from "./fixtures";
import { mockApi, renderAt } from "./render";

const N = strings.nodes;
const now = new Date("2026-11-25T15:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();

const unitCard = {
  id: "rz-unit-0b0c0d",
  name: "Bucket node",
  role: "unit",
  simulated: false,
  power: "usb",
  liveness: "online",
  last_seen_at: ago(1),
  next_wake_at: null,
  battery_pct: null,
  values: [
    {
      entity_id: "level_low",
      class: "water_level",
      unit: null,
      value: true,
      quality: "ok",
      time: ago(1),
      stale: false,
    },
    {
      entity_id: "level_critical",
      class: "water_level",
      unit: null,
      value: false,
      quality: "ok",
      time: ago(1),
      stale: false,
    },
  ],
};
const potCard = {
  ...unitCard,
  id: "rz-pot-9f04e1",
  name: "Monstera pot",
  role: "pot",
  power: "battery",
  liveness: "asleep",
  last_seen_at: "2026-11-25T14:20:00Z",
  next_wake_at: "2026-11-25T17:20:00Z",
  battery_pct: 82,
  values: [
    { entity_id: "soil_moisture", class: "moisture", unit: "%", value: 44, quality: "ok", time: ago(40), stale: false },
  ],
};

function api(extra: Record<string, unknown> = {}) {
  return mockApi({
    [`GET /api/systems/${SYS_ID}`]: system(),
    [`GET /api/locations/${ROOM.id}`]: ROOM,
    "GET /api/species": species,
    "GET /api/plants": [plant()],
    "GET /api/settings": { timezone: "UTC", developer_mode: false },
    "GET /api/readings/latest": {
      ph: { value: 6.6, time: ago(2), source: "node", node_id: unitCard.id, stale: false },
      ec: { value: 1.4, time: ago(60 * 24), source: "manual" },
      water_c: { value: 21.3, time: ago(30), source: "node", node_id: unitCard.id, stale: true },
    },
    [`GET /api/systems/${SYS_ID}/nodes`]: [unitCard, potCard],
    ...extra,
  });
}
const open = () => renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now }));
afterEach(() => {
  vi.useRealTimers();
});

describe("node values on a system", () => {
  it("the readings card says where each value came from; an old node value is muted", async () => {
    api();
    open();
    const card = await screen.findByRole("region", { name: strings.readings.title });
    const ph = await within(card).findByText("pH");
    expect(ph.closest(".reading-row")).toHaveTextContent(/node · 2 min ago/);
    expect(within(card).getByText("EC").closest(".reading-row")).toHaveTextContent(/you · yesterday/);
    expect(within(card).getByText(strings.readings.metric.water_c!).closest(".reading-row")).toHaveAttribute(
      "data-stale",
      "true",
    );
  });

  it("refreshes every 5 s while open (node values keep coming)", async () => {
    const calls = api();
    open();
    await screen.findByRole("region", { name: strings.readings.title });
    const count = () => calls.filter((c) => c.path === "/api/readings/latest").length;
    const first = count();
    await vi.advanceTimersByTimeAsync(5500);
    await waitFor(() => expect(count()).toBeGreaterThan(first));
  });

  it("a card per node: status, water marks, battery and soil, linking to the node", async () => {
    api();
    open();
    const unit = await screen.findByRole("link", { name: /Bucket node/ });
    expect(unit).toHaveAttribute("href", `/nodes/${unitCard.id}`);
    expect(unit).toHaveTextContent(/Unit node · online/);
    expect(unit).toHaveTextContent(N.card.levelLow(true));
    expect(unit).toHaveTextContent(N.card.levelCritical(false));
    const pot = screen.getByRole("link", { name: /Monstera pot/ });
    expect(pot).toHaveTextContent(/Last online 14:20 · next wake ~17:20 · battery 82 %/);
    expect(pot).toHaveTextContent("44 %");
  });

  it("a late node reads 'late · was due HH:MM', never a function's source", async () => {
    api({ [`GET /api/systems/${SYS_ID}/nodes`]: [{ ...potCard, liveness: "late" }] });
    open();
    const pot = await screen.findByRole("link", { name: /Monstera pot/ });
    expect(pot).toHaveTextContent(/Pot node · late · was due 17:20/);
    expect(pot).not.toHaveTextContent("=>");
  });

  it("a pot's water float says where the water is, in plain words and without an alert tone", async () => {
    const float = (value: boolean) => ({
      entity_id: "level_pot",
      class: "water_level",
      unit: null,
      value,
      quality: "ok",
      time: ago(1),
      stale: false,
    });
    api({ [`GET /api/systems/${SYS_ID}/nodes`]: [{ ...potCard, values: [float(false)] }] });
    open();
    const below = await screen.findByText(N.card.potFloat(false));
    expect(N.card.potFloat(false)).toBe("Water level float: water below it");
    expect(below).not.toHaveAttribute("data-warn");
    expect(below.textContent).not.toMatch(/\b(on|off|low|critical)\b/i);
  });

  it("a leak probe reads dry or wet, and only a wet one is flagged", async () => {
    const leak = (entity_id: string, value: boolean) => ({
      entity_id,
      class: "leak",
      unit: null,
      value,
      quality: "ok",
      time: ago(1),
      stale: false,
    });
    api({
      [`GET /api/systems/${SYS_ID}/nodes`]: [
        { ...unitCard, role: "rack", values: [leak("leak_tray_1", false), leak("leak_tray_2", true)] },
      ],
    });
    open();
    const dry = await screen.findByText(N.card.leak("Leak tray 1", false));
    expect(dry).not.toHaveAttribute("data-warn");
    expect(dry).not.toHaveAttribute("data-danger");
    expect(screen.getByText(N.card.leak("Leak tray 2", true))).toHaveAttribute("data-danger", "true");
  });

  it("node events show in the system's history", async () => {
    api({
      [`GET /api/systems/${SYS_ID}/timeline`]: [
        {
          id: "node_event:1",
          time: ago(5),
          kind: "node_event",
          data: { type: "went_offline", node_id: unitCard.id, node_name: "Bucket node" },
        },
      ],
    });
    open();
    expect(await screen.findByText("Bucket node went offline")).toBeInTheDocument();
  });
});

describe("test systems", () => {
  it("are marked TEST", async () => {
    api({ [`GET /api/systems/${SYS_ID}`]: system({ is_test: true }) });
    open();
    expect(await screen.findByText(N.testBadge)).toBeInTheDocument();
  });

  it("the edit form has the Test system switch only in developer mode", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const calls = api({
      "GET /api/settings": { timezone: "UTC", developer_mode: true },
      [`PATCH /api/systems/${SYS_ID}`]: system({ is_test: true }),
    });
    open();
    await user.click(await screen.findByRole("button", { name: strings.system.menu }));
    await user.click(screen.getByRole("button", { name: strings.system.edit }));
    const sw = await screen.findByRole("switch", { name: N.testSystem });
    await user.click(sw);
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ is_test: true }));
  });
});
