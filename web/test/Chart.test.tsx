import type { SeriesView } from "@rhizel/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChartView } from "../src/components/sensors/ChartView";
import { strings } from "../src/strings";
import { mockApi, renderAt } from "./render";

type Axis = { values?: (u: unknown, splits: number[]) => string[] };
const made: { data: unknown[][]; opts: { height: number; axes: Axis[] } }[] = [];
vi.mock("uplot", () => {
  class FakePlot {
    static paths = { stepped: () => () => null };
    constructor(opts: { height: number; axes: Axis[] }, data: unknown[][]) {
      made.push({ opts, data });
    }
    setSize() {}
    destroy() {}
  }
  return { default: FakePlot };
});
vi.mock("uplot/dist/uPlot.min.css", () => ({}));

afterEach(() => {
  made.length = 0;
  localStorage.clear();
});

const T0 = Date.UTC(2026, 10, 28, 10, 0);
const series = (o: Partial<SeriesView> = {}): SeriesView => ({
  points: [
    [T0, 22.1],
    [T0 + 60_000, null],
    [T0 + 120_000, 26.4],
  ],
  binary: false,
  unit: "°C",
  stats: { min: 20.6, avg: 22.9, max: 26.4 },
  manual: [[T0 + 30_000, 23]],
  care: [{ t: T0, kind: "top_up" }],
  gaps: [[T0 + 50_000, T0 + 70_000]],
  limits: { min: 15, max: 24, crit_max: 26 },
  band: [18, 22],
  ...o,
});
const SYS = "11111111-1111-4111-8111-111111111111";

describe("chart", () => {
  it("shows the line, the plants' band, the legend and lowest / average / highest", async () => {
    mockApi({ [`GET /api/systems/${SYS}/series`]: series() });
    renderAt(<ChartView source={{ system_id: SYS, metric: "water_c" }} />, { path: "/", url: "/" });
    expect(await screen.findByRole("img", { name: "Water temperature over 7 d, 20.6 to 26.4 °C" })).toBeInTheDocument();
    expect(screen.getByText("Your plants like 18–22 °C")).toBeInTheDocument();
    expect(screen.getByText("You logged")).toBeInTheDocument();
    expect(screen.getByText("Node offline")).toBeInTheDocument();
    expect(screen.getByText("22.9 °C")).toBeInTheDocument();
    // One x axis for the line and the logged dot, in seconds.
    expect(made[0]!.data[0]).toEqual([T0 / 1000, T0 / 1000 + 30, T0 / 1000 + 60, T0 / 1000 + 120]);
    expect(made[0]!.data[1]).toEqual([22.1, null, null, 26.4]);
    expect(made[0]!.data[2]).toEqual([null, 23, null, null]);
    // Times on the axis in 24 h, the app's way (not uPlot's "11:00pm 11/28/26").
    const labels = made[0]!.opts.axes[0]!.values!(null, [T0 / 1000, T0 / 1000 + 3600]);
    expect(labels.join(" ")).not.toMatch(/am|pm|\//i);
  });

  it("the range chips change what's asked for, and are remembered", async () => {
    const calls = mockApi({
      [`GET /api/systems/${SYS}/series`]: (_b: unknown, url: URL) => series({ unit: url.search }),
    });
    renderAt(<ChartView source={{ system_id: SYS, metric: "ph" }} />, { path: "/", url: "/" });
    await screen.findByRole("group", { name: "Range" });
    await userEvent.click(screen.getByRole("button", { name: "30 d" }));
    await waitFor(() => expect(calls.at(-1)).toBeTruthy());
    expect(localStorage.getItem("rz-chart-range")).toBe("30d");
    expect(screen.getByRole("button", { name: "30 d" })).toHaveAttribute("aria-pressed", "true");
  });

  it("says so when there's nothing in the range", async () => {
    mockApi({ "GET /api/nodes/rz-pot-1/entities/air_rh/series": series({ points: [], manual: [], stats: null }) });
    renderAt(<ChartView source={{ node_id: "rz-pot-1", entity_id: "air_rh", label: "Humidity", unit: "%" }} />, {
      path: "/",
      url: "/",
    });
    expect(await screen.findByText("No values in this range yet.")).toBeInTheDocument();
  });

  it("says so when one value can't make a line yet", async () => {
    mockApi({ [`GET /api/systems/${SYS}/series`]: series({ points: [[T0, 63]], manual: [], stats: null }) });
    renderAt(<ChartView source={{ system_id: SYS, metric: "water_c" }} />, { path: "/", url: "/" });
    expect(await screen.findByText(strings.chart.onlyOne)).toBeInTheDocument();
    expect(made).toHaveLength(0);
  });
});
