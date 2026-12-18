import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ValueChips } from "../src/components/external/ValueChips";
import { ChartView } from "../src/components/sensors/ChartView";
import { lightLine } from "../src/lightLine";
import { Equipment } from "../src/pages/Equipment";
import { strings } from "../src/strings";
import { external, sensor } from "./externalFixtures";
import { EQUIPMENT_ID, equipment, lightView, ROOM, settingsFixture } from "./fixtures";
import { mockApi, renderAt } from "./render";

const AREA = "44444444-4444-4444-8444-444444444444";
const V = strings.external.values;

const reading = (over: Record<string, unknown>) => ({ ...sensor.readings[0]!, ...over });
const withReadings = (readings: unknown[], dev: Record<string, unknown> = {}) =>
  external({ devices: [{ ...sensor, ...dev, readings } as never] });

describe("Value chips", () => {
  it("shows fresh values, a quiet one muted with its age, and nothing for a place without a device", async () => {
    mockApi({
      "GET /api/external": withReadings([
        reading({ last_value: 1204 }),
        reading({
          id: "r2",
          metric: "air_c",
          path: "temperature",
          last_value: 19.4,
          fresh: false,
          last_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
        }),
      ]),
    });
    renderAt(<ValueChips type="area" id={AREA} name="Windowsill" />, { path: "/", url: "/" });
    expect(await screen.findByRole("button", { name: /Light 1,204 lx/ })).not.toHaveClass("ext-chip-stale");
    const stale = screen.getByRole("button", { name: /Air temperature 19.4 °C, 3 h ago/ });
    expect(stale).toHaveClass("ext-chip-stale");
    expect(stale).toHaveTextContent("19.4 °C · 3 h ago");
  });

  it("renders nothing when no device reading is placed there", async () => {
    mockApi({ "GET /api/external": external() });
    const { container } = renderAt(<ValueChips type="area" id="other" name="x" />, { path: "/", url: "/" });
    await waitFor(() => expect(container.querySelector(".ext-chip")).toBeNull());
  });
});

describe("Chart source", () => {
  it("draws device readings, keeps hand readings as dots and names the device", async () => {
    mockApi({
      "GET /api/external": external(),
      "GET /api/env-series": {
        metric: "lux",
        unit: "lx",
        points: [
          { time: "2026-12-18T08:00:00.000Z", value: 900, source: "device" },
          { time: "2026-12-18T09:00:00.000Z", value: 1100, source: "device" },
          { time: "2026-12-18T09:30:00.000Z", value: 1000, source: "hand", id: "h1" },
        ],
      },
    });
    renderAt(
      <ChartView source={{ env: { type: "area", id: AREA }, env_metric: "lux", label: "Light", unit: "lx" }} />,
      { path: "/", url: "/" },
    );
    expect(await screen.findByText(V.comesFrom)).toBeInTheDocument();
    const row = screen.getByRole("link", { name: /Windowsill sensor/ });
    expect(row).toHaveAttribute("href", "/settings/devices");
    expect(row).toHaveTextContent(/External device · /);
    expect(screen.getByText(strings.chart.logged)).toBeInTheDocument();
  });

  it("notes a quiet device", async () => {
    mockApi({
      "GET /api/external": withReadings([
        reading({ fresh: false, last_at: new Date(Date.now() - 3 * 3600_000).toISOString() }),
      ]),
      "GET /api/env-series": { metric: "lux", unit: "lx", points: [] },
    });
    renderAt(
      <ChartView source={{ env: { type: "area", id: AREA }, env_metric: "lux", label: "Light", unit: "lx" }} />,
      { path: "/", url: "/" },
    );
    expect(await screen.findByText(V.quietSource("3 h"))).toBeInTheDocument();
  });
});

describe("Light line", () => {
  it("names the device a value came from", () => {
    const l = lightView({ verdict: "in_range", source: "device", device_name: "Windowsill sensor" });
    expect(lightLine(l, "lux").text).toBe("23k lx · in range · from Windowsill sensor");
    const quiet = lightLine({ ...l, stale: true }, "lux");
    expect(quiet.text).toContain("from Windowsill sensor");
    expect(quiet.tone).toBe("muted");
  });
});

describe("Equipment with a plug", () => {
  const detail = (over: Record<string, unknown> = {}) => ({
    ...equipment({ watts: 40, used_watts: 41, ...over }),
    month_cost_minor: 1490,
    month_kwh: 18.4,
    readings: [],
    reaches: { whole_room: false, counts: { systems: 0, vessels: 0, plants: 0 }, areas: [], items: [] },
  });
  const routes = (d: Record<string, unknown>) => ({
    [`GET /api/equipment/${EQUIPMENT_ID}`]: d,
    "GET /api/locations": [ROOM],
    "GET /api/settings": settingsFixture(),
    "GET /api/racks": [],
    "GET /api/systems": [],
    "GET /api/vessels": [],
    "GET /api/plants": [],
    "GET /api/areas": [],
    "GET /api/env-series": { metric: "watts", unit: "W", points: [] },
    "GET /api/external": external({
      devices: [
        {
          ...sensor,
          name: "Grow light plug",
          readings: [
            reading({ metric: "watts", unit: "W", target_type: "equipment", target_id: EQUIPMENT_ID, last_value: 41 }),
          ],
        } as never,
      ],
    }),
  });

  it("shows the plug, how the month was counted and the watts chart", async () => {
    mockApi(
      routes(
        detail({
          power: "metered",
          plug: {
            watts: 41,
            on: true,
            time: new Date(Date.now() - 60_000).toISOString(),
            stale: false,
            device: "Grow light plug",
          },
          month_metered: { days: 18, estimated_days: 2 },
        }),
      ),
    );
    renderAt(<Equipment />, { path: "/equipment/:id", url: `/equipment/${EQUIPMENT_ID}` });
    const plug = await screen.findByText(strings.external.plug.row);
    expect(plug.closest(".kit-row")).toHaveTextContent("41 W · On");
    expect(plug.closest(".kit-row")).toHaveTextContent("Grow light plug");
    expect(await screen.findByText(strings.external.plug.month.someEstimated(2, 18))).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: strings.external.plug.watts })).toBeInTheDocument();
  });

  it("offers 'Counted by its plug' only with a watts reading placed", async () => {
    const withPlug = routes(detail());
    mockApi(withPlug);
    const view = renderAt(<Equipment />, { path: "/equipment/:id", url: `/equipment/${EQUIPMENT_ID}` });
    await userEvent.click(await screen.findByRole("button", { name: strings.actions.edit }));
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByRole("button", { name: strings.external.plug.power.metered }),
    ).toBeInTheDocument();
    view.unmount();
    mockApi({ ...withPlug, "GET /api/external": external({ devices: [] }) });
    renderAt(<Equipment />, { path: "/equipment/:id", url: `/equipment/${EQUIPMENT_ID}` });
    await userEvent.click(await screen.findByRole("button", { name: strings.actions.edit }));
    const again = await screen.findByRole("dialog");
    expect(within(again).queryByRole("button", { name: strings.external.plug.power.metered })).toBeNull();
  });
});
