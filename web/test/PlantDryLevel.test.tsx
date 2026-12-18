import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dryPctValid, toDraft, toSpecies } from "../src/components/species/speciesDraft";
import { Plant } from "../src/pages/Plant";
import { strings } from "../src/strings";
import { plant, SYS_ID, species, system } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

const D = strings.plant.dry;
const pid = plant().id;
const level = (over: Record<string, unknown> = {}) => ({
  pct: 30,
  source: "default",
  species_pct: null,
  suggestion: { pct: 38, median_of: 5 },
  ...over,
});

function api(
  opts: {
    dry?: unknown;
    soil?: boolean;
    suggest?: boolean;
    overrides?: Record<string, unknown>;
    fail?: boolean;
    moisture?: unknown;
  } = {},
) {
  const { dry = level(), soil = true, suggest = true, overrides = {}, fail = false, moisture = null } = opts;
  const p = plant({ dry_level: dry, care_overrides: overrides, soil_moisture: moisture });
  return mockApi({
    [`GET /api/plants/${pid}`]: p,
    "GET /api/species": species,
    [`GET /api/species/${p.species.id}`]: species[0],
    [`GET /api/systems/${SYS_ID}`]: soil ? system({ type: "soil_pot", layout: { type: "single" } }) : system(),
    "GET /api/systems": [system()],
    "GET /api/locations": [],
    "GET /api/areas": [],
    "GET /api/affects": [],
    "GET /api/vessels": [],
    "GET /api/plants": [p],
    "GET /api/settings": { timezone: "UTC", suggest_dry_levels: suggest },
    "GET /api/readings/latest": {},
    [`GET /api/plants/${pid}/timeline`]: [],
    [`GET /api/plants/${pid}/harvests`]: { harvests: [], stats: { harvests: 0 } },
    [`GET /api/plants/${pid}/health-issues`]: [],
    [`POST /api/plants/${pid}/dry-level/accept`]: fail ? httpError(422, "Not possible now", "no_suggestion") : p,
    [`POST /api/plants/${pid}/dry-level/dismiss`]: p,
    [`PATCH /api/plants/${pid}`]: p,
  });
}
const open = () => renderAt(<Plant />, { path: "/plants/:id", url: `/plants/${pid}` });
const fold = async () => (await screen.findByText(strings.plantFocus.aboutPlant)).closest("details")!;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const M = strings.plant.moisture;
const probe = (over: Record<string, unknown> = {}) => ({
  value: 38,
  unit: "%",
  at: "2026-12-18T11:30:00Z",
  calibrated: true,
  source: "node",
  node_id: "n-1",
  entity_id: "soil_moisture",
  device_id: null,
  device_name: null,
  stale: false,
  ...over,
});
const fromDevice = (over: Record<string, unknown> = {}) =>
  probe({
    calibrated: null,
    source: "device",
    node_id: null,
    entity_id: null,
    device_id: "d-1",
    device_name: "Balcony soil sensor",
    ...over,
  });

describe("a soil-pot plant's moisture card", () => {
  it("shows the newest reading with its time and the dry level", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T15:00:00Z"));
    api({ moisture: probe() });
    open();
    const card = await screen.findByRole("region", { name: M.title });
    expect(card).toHaveTextContent("38 % · 11:30");
    expect(card).toHaveTextContent("Dry at 30 %");
    expect(within(card).getByRole("img", { name: "Soil moisture 38 %" })).toBeInTheDocument();
    expect(within(card).queryByText(M.needsCalibrating, { exact: false })).toBeNull();
  });

  it("says how long ago an older reading was", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T15:00:00Z"));
    api({ moisture: probe({ at: "2026-12-16T11:30:00Z" }) });
    open();
    const card = await screen.findByRole("region", { name: M.title });
    expect(card).toHaveTextContent("38 % · 2 d ago");
  });

  it("says when there is no reading yet", async () => {
    api({ moisture: probe({ value: null, at: null, calibrated: false }) });
    open();
    expect(await screen.findByText(M.noReading)).toBeInTheDocument();
  });

  it("links an uncalibrated probe to its calibration", async () => {
    api({ moisture: probe({ calibrated: false }) });
    open();
    const card = await screen.findByRole("region", { name: M.title });
    expect(card).toHaveTextContent(M.needsCalibrating);
    expect(within(card).getByRole("link", { name: M.calibrate })).toHaveAttribute(
      "href",
      "/nodes/n-1?calibrate=soil_moisture",
    );
  });

  it("names the device a reading comes from, with no calibration line", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T15:00:00Z"));
    api({ moisture: fromDevice() });
    open();
    const card = await screen.findByRole("region", { name: M.title });
    expect(card).toHaveTextContent("38 % · 11:30");
    expect(card).toHaveTextContent(M.fromDevice("Balcony soil sensor"));
    expect(within(card).queryByText(M.quiet, { exact: false })).toBeNull();
    expect(within(card).queryByText(M.needsCalibrating, { exact: false })).toBeNull();
    expect(within(card).queryByRole("link", { name: M.calibrate })).toBeNull();
  });

  it("shows a quiet device's reading as an older one, never as fresh", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T15:00:00Z"));
    api({ moisture: fromDevice({ stale: true }) });
    open();
    const card = await screen.findByRole("region", { name: M.title });
    expect(card).not.toHaveTextContent("38 % · 11:30");
    expect(card).toHaveTextContent(/38 % · \d+ h ago/);
    expect(card).toHaveTextContent(`${M.fromDevice("Balcony soil sensor")} · ${M.quiet}`);
    expect(within(card).queryByRole("link", { name: M.calibrate })).toBeNull();
  });

  it("has no card for a plant without a probe", async () => {
    api();
    open();
    await fold();
    expect(screen.queryByRole("region", { name: M.title })).toBeNull();
  });
});

describe("a plant's dry level", () => {
  it("asks about a drier level when the learned one is higher", async () => {
    api();
    open();
    expect(await screen.findByText(D.sooner("Habanero 1"))).toBeInTheDocument();
    expect(screen.getByText(D.body(5, 38, 30))).toBeInTheDocument();
  });

  it("asks about a later watering when the learned level is lower", async () => {
    api({ dry: level({ suggestion: { pct: 22, median_of: 5 } }) });
    open();
    expect(await screen.findByText(D.later("Habanero 1"))).toBeInTheDocument();
  });

  it("stays quiet when the setting is off", async () => {
    const calls = api({ suggest: false });
    open();
    await fold();
    await waitFor(() => expect(calls.some((c) => c.path === "/api/settings")).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(D.sooner("Habanero 1"))).toBeNull();
  });

  it("stays quiet without a suggestion", async () => {
    api({ dry: level({ suggestion: null }) });
    open();
    await fold();
    expect(screen.queryByRole("button", { name: D.notNow })).toBeNull();
  });

  it("accepts the suggested level", async () => {
    const calls = api();
    open();
    await userEvent.click(await screen.findByRole("button", { name: D.accept(38) }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/dry-level/accept"))).toBe(true),
    );
  });

  it("says so when the level is set", async () => {
    api();
    open();
    await userEvent.click(await screen.findByRole("button", { name: D.accept(38) }));
    expect(await screen.findByText(D.accepted(38))).toBeInTheDocument();
  });

  it("shows the error in a toast when accepting fails", async () => {
    api({ fail: true });
    open();
    await userEvent.click(await screen.findByRole("button", { name: D.accept(38) }));
    expect(await screen.findByText(strings.errors.internal)).toBeInTheDocument();
    expect(screen.queryByText(D.accepted(38))).toBeNull();
  });

  it("dismisses it with Not now", async () => {
    const calls = api();
    open();
    await userEvent.click(await screen.findByRole("button", { name: D.notNow }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/dry-level/dismiss"))).toBe(true),
    );
  });

  it("shows the level among the care targets with where it comes from", async () => {
    api({ dry: level({ source: "species", pct: 35, species_pct: 35, suggestion: null }) });
    open();
    const f = await fold();
    const row = (await within(f).findByText(D.label)).closest(".target-row")!;
    expect(row).toHaveTextContent(`${D.label}35 % · ${D.sources.species}`);
    expect(row).not.toHaveTextContent(`${D.label}${D.dryAt(35)}`);
    expect(within(f).queryByText(strings.species.metrics.ph!)).toBeNull();
  });

  it("shows no Dry at without a moisture probe", async () => {
    api({ dry: null });
    open();
    const f = await fold();
    await within(f).findByRole("button", { name: new RegExp(strings.plantFocus.change) });
    expect(within(f).queryByText(D.label)).toBeNull();
  });

  it("the stepper saves the stage's own level and Reset takes it back", async () => {
    const calls = api({ dry: level({ species_pct: 35, source: "species", pct: 35, suggestion: null }) });
    const user = userEvent.setup();
    open();
    await user.click(await within(await fold()).findByRole("button", { name: strings.plant.editOverrides }));
    const group = await screen.findByRole("group", { name: D.label });
    await user.click(within(group).getByRole("button", { name: strings.fields.more(D.label) }));
    await user.click(screen.getByRole("button", { name: strings.plant.overridesSave }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH" && c.path === `/api/plants/${pid}`)?.body).toMatchObject({
        care_overrides: { fruiting: { dry_pct: 40 } },
      }),
    );
  });

  it("the stepper sits in a row with its label, so it keeps its own size at the right", async () => {
    api({ dry: level({ species_pct: 35, source: "species", pct: 35, suggestion: null }) });
    const user = userEvent.setup();
    open();
    await user.click(await within(await fold()).findByRole("button", { name: strings.plant.editOverrides }));
    const group = await screen.findByRole("group", { name: D.label });
    expect(group.parentElement).toHaveClass("node-setting-row");
    expect(group.parentElement).toHaveTextContent(D.label);
  });

  it("Reset falls back to the default of 30 % when the species has none", async () => {
    api({
      dry: level({ species_pct: null, source: "plant", pct: 50, suggestion: null }),
      overrides: { fruiting: { dry_pct: 50 } },
    });
    const user = userEvent.setup();
    open();
    await user.click(await within(await fold()).findByRole("button", { name: strings.plant.editOverrides }));
    const group = await screen.findByRole("group", { name: D.label });
    await user.click(await screen.findByRole("button", { name: D.reset }));
    expect(group).toHaveTextContent("30 %");
    expect(screen.getByText(D.defaultHint(30))).toBeInTheDocument();
  });

  it("Reset clears the stage's level", async () => {
    const calls = api({
      dry: level({ species_pct: 35, source: "plant", pct: 50, suggestion: null }),
      overrides: { fruiting: { dry_pct: 50 } },
    });
    const user = userEvent.setup();
    open();
    await user.click(await within(await fold()).findByRole("button", { name: strings.plant.editOverrides }));
    const group = await screen.findByRole("group", { name: D.label });
    expect(group).toHaveTextContent("50 %");
    await user.click(await screen.findByRole("button", { name: D.reset }));
    // Reset shows the level the stage falls back to, not the old one.
    expect(group).toHaveTextContent("35 %");
    expect(group).not.toHaveTextContent("50 %");
    expect(screen.getByText(D.speciesHint(35))).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: strings.plant.overridesSave }));
    await waitFor(() => {
      const body = calls.find((c) => c.method === "PATCH" && c.path === `/api/plants/${pid}`)?.body as {
        care_overrides: Record<string, Record<string, unknown>>;
      };
      expect(body.care_overrides.fruiting).not.toHaveProperty("dry_pct");
    });
  });
});

describe("a species' dry level", () => {
  it("rides through the species form", () => {
    const sp = { ...species[1]!, profiles: { default: { dry_pct: 35 } } };
    const d = toDraft(sp as never);
    expect(d.profiles.default!.dry_pct).toBe("35");
    expect(toSpecies(d, sp.id).data!.profiles.default!.dry_pct).toBe(35);
  });

  it("takes only an empty value or a whole number from 0 to 100", () => {
    for (const ok of ["", " ", "0", "35", "100"]) expect(dryPctValid(ok)).toBe(true);
    for (const bad of ["101", "-1", "30.5", "abc"]) expect(dryPctValid(bad)).toBe(false);
    const sp = { ...species[1]!, profiles: { default: { dry_pct: 35 } } };
    const d = toDraft(sp as never);
    d.profiles.default!.dry_pct = "130";
    expect(toSpecies(d, sp.id).success).toBe(false);
  });
});
