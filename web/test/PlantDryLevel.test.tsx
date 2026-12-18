import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toDraft, toSpecies } from "../src/components/species/speciesDraft";
import { Plant } from "../src/pages/Plant";
import { strings } from "../src/strings";
import { plant, SYS_ID, species, system } from "./fixtures";
import { mockApi, renderAt } from "./render";

const D = strings.plant.dry;
const pid = plant().id;
const level = (over: Record<string, unknown> = {}) => ({
  pct: 30,
  source: "default",
  species_pct: null,
  suggestion: { pct: 38, median_of: 5 },
  ...over,
});

function api(opts: { dry?: unknown; soil?: boolean; suggest?: boolean; overrides?: Record<string, unknown> } = {}) {
  const { dry = level(), soil = true, suggest = true, overrides = {} } = opts;
  const p = plant({ dry_level: dry, care_overrides: overrides });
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
    [`POST /api/plants/${pid}/dry-level/accept`]: p,
    [`POST /api/plants/${pid}/dry-level/dismiss`]: p,
    [`PATCH /api/plants/${pid}`]: p,
  });
}
const open = () => renderAt(<Plant />, { path: "/plants/:id", url: `/plants/${pid}` });
const fold = async () => (await screen.findByText(strings.plantFocus.aboutPlant)).closest("details")!;

afterEach(() => vi.unstubAllGlobals());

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
    expect(row).toHaveTextContent(`${D.dryAt(35)} · ${D.sources.species}`);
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

  it("Reset clears the stage's level", async () => {
    const calls = api({
      dry: level({ species_pct: 35, source: "plant", pct: 50, suggestion: null }),
      overrides: { fruiting: { dry_pct: 50 } },
    });
    const user = userEvent.setup();
    open();
    await user.click(await within(await fold()).findByRole("button", { name: strings.plant.editOverrides }));
    await user.click(await screen.findByRole("button", { name: D.reset }));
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
});
