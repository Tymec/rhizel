import type { SystemTargetView } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TargetsCard } from "../src/components/sensors/TargetsCard";
import { strings } from "../src/strings";
import { SYS_ID } from "./fixtures";
import { mockApi, renderAt } from "./render";

const T = strings.targets;
const view = (o: Partial<Record<string, Partial<SystemTargetView>>> = {}): SystemTargetView[] =>
  (
    [
      { metric: "ph", limits: { min: 5.8, max: 6.3 }, from: "plants", plants: [5.8, 6.3], set_on: null },
      { metric: "ec", limits: { min: 1.6, max: 2.2 }, from: "yours", plants: [1.8, 2.5], set_on: null },
      {
        metric: "water_c",
        limits: { min: 15, max: 24, crit_max: 26 },
        from: "built_in",
        plants: [18, 22],
        set_on: null,
      },
      { metric: "air_c", limits: {}, from: "none", plants: null, set_on: null },
      { metric: "humidity_pct", limits: { min: 50, max: 70 }, from: "yours", plants: null, set_on: null },
    ] as SystemTargetView[]
  ).map((x) => ({ ...x, ...o[x.metric] }));

describe("targets card", () => {
  it("says where each comes from", async () => {
    mockApi({ [`GET /api/systems/${SYS_ID}/targets`]: view() });
    renderAt(<TargetsCard systemId={SYS_ID} />, { path: "/", url: "/" });
    const card = await screen.findByRole("region", { name: T.title });
    expect(within(card).getByText("5.8–6.3")).toBeInTheDocument();
    expect(within(card).getAllByText(T.fromPlants)).toHaveLength(1);
    expect(within(card).getAllByText(T.yours)).toHaveLength(2);
    expect(within(card).getByText("15–24 °C")).toBeInTheDocument();
    expect(within(card).getByText(T.urgentAbove(26, "°C"))).toBeInTheDocument();
    expect(within(card).queryByText(strings.chart.metric.air_c)).toBeNull();
  });

  it("a built-in target with only an urgent lower limit says so", async () => {
    mockApi({
      [`GET /api/systems/${SYS_ID}/targets`]: view({ water_c: { limits: { min: 15, max: 24, crit_min: 12 } } }),
    });
    renderAt(<TargetsCard systemId={SYS_ID} />, { path: "/", url: "/" });
    const card = await screen.findByRole("region", { name: T.title });
    expect(within(card).getByText(T.urgentBelow(12, "°C"))).toBeInTheDocument();
  });

  it("the sheet saves only what changed, and puts a metric back to the plants' range", async () => {
    const calls = mockApi({
      [`GET /api/systems/${SYS_ID}/targets`]: view(),
      [`PUT /api/systems/${SYS_ID}/targets`]: view(),
    });
    renderAt(<TargetsCard systemId={SYS_ID} />, { path: "/", url: "/" });
    await userEvent.click(await screen.findByRole("button", { name: T.edit }));
    const sheet = await screen.findByRole("dialog");
    const max = within(sheet).getByRole("textbox", { name: `${strings.chart.metric.ph} ${T.max}` });
    await userEvent.clear(max);
    await userEvent.type(max, "6.2");
    await userEvent.click(within(sheet).getByRole("button", { name: T.backToPlants(strings.chart.metric.ec) }));
    await userEvent.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ ph: { min: 5.8, max: 6.2 }, ec: null }),
    );
  });

  it("air limits are only the grower's own: no plants' range to go back to", async () => {
    mockApi({ [`GET /api/systems/${SYS_ID}/targets`]: view() });
    renderAt(<TargetsCard systemId={SYS_ID} />, { path: "/", url: "/" });
    await userEvent.click(await screen.findByRole("button", { name: T.edit }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("button", { name: T.clearOwn(strings.chart.metric.humidity_pct) })).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: T.backToPlants(strings.chart.metric.humidity_pct) })).toBeNull();
    // air_c has no limits of the grower's: the sheet says where its alerts come from.
    expect(within(sheet).getByText(T.airOwnOnly)).toBeInTheDocument();
  });

  it("water targets of a shared reservoir are set on its own system", async () => {
    const other = "77777777-7777-4777-8777-777777777777";
    const on = { system_id: other, name: "Rack tote" };
    mockApi({
      [`GET /api/systems/${SYS_ID}/targets`]: view({ ph: { set_on: on }, ec: { set_on: on }, water_c: { set_on: on } }),
    });
    renderAt(<TargetsCard systemId={SYS_ID} />, { path: "/", url: "/" });
    const card = await screen.findByRole("region", { name: T.title });
    expect(within(card).getAllByRole("link", { name: T.setOn("Rack tote") })).toHaveLength(3);
    await userEvent.click(within(card).getByRole("button", { name: T.edit }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).queryByRole("textbox", { name: `${strings.chart.metric.ph} ${T.max}` })).toBeNull();
    expect(
      within(sheet).getByRole("textbox", { name: `${strings.chart.metric.humidity_pct} ${T.max}` }),
    ).toBeInTheDocument();
  });

  it("refuses a minimum above the maximum before sending", async () => {
    const calls = mockApi({ [`GET /api/systems/${SYS_ID}/targets`]: view() });
    renderAt(<TargetsCard systemId={SYS_ID} />, { path: "/", url: "/" });
    await userEvent.click(await screen.findByRole("button", { name: T.edit }));
    const sheet = await screen.findByRole("dialog");
    const min = within(sheet).getByRole("textbox", { name: `${strings.chart.metric.ph} ${T.min}` });
    await userEvent.clear(min);
    await userEvent.type(min, "7");
    await userEvent.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    expect(await within(sheet).findByText(T.minAboveMax)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("says so when a value isn't a number", async () => {
    mockApi({ [`GET /api/systems/${SYS_ID}/targets`]: view() });
    renderAt(<TargetsCard systemId={SYS_ID} />, { path: "/", url: "/" });
    await userEvent.click(await screen.findByRole("button", { name: T.edit }));
    const sheet = await screen.findByRole("dialog");
    const max = within(sheet).getByRole("textbox", { name: `${strings.chart.metric.ec} ${T.max}` });
    await userEvent.clear(max);
    await userEvent.type(max, "lots");
    await userEvent.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    expect(await within(sheet).findByText(T.notNumber("EC"))).toBeInTheDocument();
  });
});
