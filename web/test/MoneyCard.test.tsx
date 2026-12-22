import type { ScopeMoney, TimelineEvent } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shortDay } from "../src/components/care/careWords";
import { MoneyCard } from "../src/components/costs/MoneyCard";
import { TimelineList } from "../src/components/Timeline";
import { strings } from "../src/strings";
import { settingsFixture } from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

beforeEach(() => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("pl-PL");
  setWide(false);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const M = strings.costs.money;
const plain = (s: string | null | undefined) => (s ?? "").replace(/\s/g, " ");
const PID = "p-basil-2";
const SID = "ocimum-basilicum";

const via = { type: "system" as const, name: "tote A" };
const detail = (names: string[], v: typeof via | null = via) => ({ names, more: 0, via: v, batches: [] });
const PARTS: ScopeMoney["parts"] = [
  { part: "shelf", minor: 684, detail: detail(["Part A", "Part B", "pH down"]) },
  { part: "electricity", minor: 912, detail: detail(["LED panel", "air pump"]) },
  {
    part: "seeds",
    minor: 37,
    detail: { names: [], more: 0, via: null, batches: [{ sown_on: "2026-08-12", plants: 2 }] },
  },
];
const BASIL_MONEY: ScopeMoney = {
  month_minor: 412,
  lifetime_minor: 1633,
  gave_back_minor: 720,
  passed_on: null,
  parts: PARTS,
  month_parts: [],
  since: "2026-09-02",
  badge: { tier: "behind", pct: 44, line: "Basil 2 owes you 9,13 zł. It's working on it." },
  equipment: [],
};
const harvest = (id: string, time: string, g: number, value: number | null) => ({
  id,
  time,
  count: null,
  weight_g: g,
  fruits_g: null,
  quality: null,
  note: null,
  record: false,
  value_minor: value,
  value_from: value === null ? null : "per_kg",
  override_minor: null,
});
const HARVESTS = {
  harvests: [harvest("h4", "2026-11-20T10:00:00Z", 50, 200), harvest("h3", "2026-11-06T10:00:00Z", 45, 180)],
  stats: { harvests: 2, total_count: 0, total_weight_g: 95, per_week: [] },
};

function plantCard(money: ScopeMoney = BASIL_MONEY, extra: Record<string, unknown> = {}) {
  mockApi({
    "GET /api/costs/scope": money,
    "GET /api/settings": { timezone: "UTC", currency: "PLN" },
    [`GET /api/plants/${PID}/harvests`]: HARVESTS,
    [`GET /api/species/${SID}/prices`]: [{ id: "m1", from_on: "2026-09-01", per_kg: 40, per_piece: null }],
    ...extra,
  });
  return renderAt(<MoneyCard variant="plant" scope={{ type: "plant", id: PID }} species={{ id: SID }} />, {
    path: "/plants/:id",
    url: `/plants/${PID}`,
  });
}

describe("MoneyCard, plant", () => {
  it("shows cost, gave back, the meter, the badge and the parts in amount order", async () => {
    plantCard();
    const card = await screen.findByRole("region", { name: M.moneySoFar });
    const fold = card.querySelector("details.money-parts-fold");
    expect(fold).not.toBeNull();
    expect(fold).not.toHaveAttribute("open");
    expect(within(card).getByText(M.whereItsCostCameFrom)).toBeInTheDocument();
    expect(within(card).getByText("3")).toBeInTheDocument();
    expect(plain(card.textContent)).toContain("16,33 zł");
    expect(plain(card.textContent)).toContain("7,20 zł");
    expect(within(card).getByText(M.since(shortDay("2026-09-02")))).toBeInTheDocument();
    expect(within(card).getByRole("img", { name: M.paidBack(44) })).toBeInTheDocument();
    expect(within(card).getByText(M.tierPct(strings.costs.tiers.behind, 44))).toBeInTheDocument();
    expect(within(card).getByText("Basil 2 owes you 9,13 zł. It's working on it.")).toBeInTheDocument();
    const parts = screen.getAllByTestId("money-part").map((r) => plain(r.textContent));
    expect(parts[0]).toContain("Electricity");
    expect(parts[0]).toContain("9,12 zł");
    expect(parts[0]).toContain("LED panel, air pump · its share of tote A");
    expect(parts[1]).toContain("Shelf");
    expect(parts[1]).toContain("Part A, Part B, pH down · its share of tote A");
    expect(parts[2]).toContain(`Batch ${shortDay("2026-08-12")} · 1 of 2 plants that made it`);
    // No Harvests section of its own: the plant's Harvests card carries the values.
    expect(screen.queryByRole("region", { name: strings.plant.harvests })).toBeNull();
  });

  it("the seeds part always says how many plants made it, even one", async () => {
    plantCard({
      ...BASIL_MONEY,
      parts: [
        {
          part: "seeds",
          minor: 55,
          detail: { names: [], more: 0, via: null, batches: [{ sown_on: "2026-08-12", plants: 1 }] },
        },
      ],
    });
    const [seeds] = await screen.findAllByTestId("money-part");
    expect(plain(seeds!.textContent)).toContain(`Batch ${shortDay("2026-08-12")} · 1 of 1 plants that made it`);
  });

  it("shows nothing for a plant with no money", async () => {
    const view = plantCard({ ...BASIL_MONEY, lifetime_minor: 0, gave_back_minor: 0, parts: [], badge: null });
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).startsWith("/api/costs/scope"))).toBe(true),
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(view.container.querySelector("[data-money]")).toBeNull();
    expect(screen.queryByRole("region", { name: M.moneySoFar })).toBeNull();
  });

  it("paid in good looks shows its own house and no meter", async () => {
    plantCard({
      ...BASIL_MONEY,
      gave_back_minor: 0,
      badge: { tier: "good_looks", pct: 0, line: "Monstera A pays in good looks. 16,33 zł well spent." },
    });
    const card = await screen.findByRole("region", { name: M.moneySoFar });
    expect(within(card).getByText(strings.costs.tiers.good_looks)).toBeInTheDocument();
    expect(card.querySelector('[data-tier="good_looks"] svg')).not.toBeNull();
    expect(within(card).queryByRole("img")).toBeNull();
  });

  it("wide: one panel with the parts and the harvests line", async () => {
    setWide(true);
    plantCard();
    const card = await screen.findByRole("region", { name: M.moneySoFar });
    const parts = screen.getAllByTestId("money-part").map((r) => plain(r.textContent));
    expect(parts[0]).toBe("Electricity · LED panel, air pump9,12 zł");
    expect(parts[2]).toContain(`· batch ${shortDay("2026-08-12")}, 1 of 2 plants`);
    await waitFor(() => expect(plain(card.textContent)).toContain("95 g at 40 zł/kg"));
  });

  it("wide: grams only when the harvests weren't all valued at one per-kg price", async () => {
    setWide(true);
    plantCard(BASIL_MONEY, {
      [`GET /api/plants/${PID}/harvests`]: {
        ...HARVESTS,
        harvests: [...HARVESTS.harvests, { ...harvest("h1", "2026-10-01T10:00:00Z", 30, 500), value_from: "override" }],
      },
    });
    const row = await screen.findByTestId("money-harvests");
    await waitFor(() => expect(plain(row.textContent)).toContain("· 125 g"));
    expect(plain(row.textContent)).not.toContain("/kg");
  });

  it("wide: two per-kg prices over the harvests → grams only", async () => {
    setWide(true);
    plantCard(BASIL_MONEY, {
      [`GET /api/species/${SID}/prices`]: [
        { id: "m1", from_on: "2026-09-01", per_kg: 40, per_piece: null },
        { id: "m2", from_on: "2026-11-10", per_kg: 44.5, per_piece: null },
      ],
    });
    const row = await screen.findByTestId("money-harvests");
    await waitFor(() => expect(plain(row.textContent)).toContain("· 95 g"));
    expect(plain(row.textContent)).not.toContain("/kg");
  });

  it("breakdown is collapsed by default on wide too, includes harvests in count, and opens on click", async () => {
    const user = userEvent.setup();
    setWide(true);
    plantCard();
    const card = await screen.findByRole("region", { name: M.moneySoFar });
    await waitFor(() => expect(within(card).getByTestId("money-harvests")).toBeInTheDocument());
    const fold = card.querySelector("details.money-parts-fold");
    expect(fold).not.toBeNull();
    expect(fold).not.toHaveAttribute("open");
    expect(within(fold!.querySelector("summary")!).getByText("4")).toBeInTheDocument();
    await user.click(fold!.querySelector("summary")!);
    expect(fold).toHaveAttribute("open");
  });

  it("omits breakdown fold when there are no parts or valued harvests", async () => {
    plantCard(
      { ...BASIL_MONEY, gave_back_minor: 0, parts: [] },
      {
        [`GET /api/plants/${PID}/harvests`]: {
          harvests: [],
          stats: { harvests: 0, total_count: 0, total_weight_g: 0, per_week: [] },
        },
      },
    );
    const card = await screen.findByRole("region", { name: M.moneySoFar });
    expect(card.querySelector("details.money-parts-fold")).toBeNull();
  });
});

describe("MoneyCard with Costs off", () => {
  it("draws nothing", async () => {
    const calls = mockApi({
      "GET /api/costs/scope": BASIL_MONEY,
      "GET /api/settings": settingsFixture({ currency: "PLN", extras: { costs: false } }),
    });
    const view = renderAt(<MoneyCard variant="place" scope={{ type: "system", id: "s1" }} />, {
      path: "/systems/:id",
      url: "/systems/s1",
    });
    await waitFor(() => expect(calls.some((c) => c.path === "/api/settings")).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(view.container.querySelector(".kit-card")).toBeNull();
  });
});

const place = (money: Partial<ScopeMoney>) => {
  mockApi({
    "GET /api/costs/scope": { ...BASIL_MONEY, gave_back_minor: 0, badge: null, month_parts: [], ...money },
    "GET /api/settings": { timezone: "UTC", currency: "PLN" },
  });
  return renderAt(<MoneyCard variant="place" scope={{ type: "system", id: "s1" }} />, {
    path: "/systems/:id",
    url: "/systems/s1",
  });
};

describe("MoneyCard, place", () => {
  it("all of the month passed on to its plants", async () => {
    place({
      month_minor: 1413,
      lifetime_minor: 5810,
      passed_on: { month_minor: 1413, lifetime_minor: 5810, plants: 4, batches: 0 },
    });
    const card = await screen.findByRole("region", { name: M.title });
    expect(plain(card.textContent)).toContain("14,13 zł");
    expect(plain(card.textContent)).toContain("58,10 zł");
    expect(within(card).getByText(M.thisMonth)).toBeInTheDocument();
    expect(within(card).getByText(M.sinceItStarted)).toBeInTheDocument();
    expect(plain(card.textContent)).toContain("All of it is on its 4 plants.");
    expect(within(card).getByRole("link", { name: M.seeInCosts })).toHaveAttribute("href", "/costs?system=s1");
  });

  it("part of it passed on", async () => {
    place({ month_minor: 1413, passed_on: { month_minor: 1000, lifetime_minor: 1000, plants: 1, batches: 0 } });
    const card = await screen.findByRole("region", { name: M.title });
    expect(plain(card.textContent)).toContain("10,00 zł of it on its 1 plant.");
  });

  it("no passed-on line when nothing passes on (a room)", async () => {
    place({ month_minor: 1413, passed_on: null });
    const card = await screen.findByRole("region", { name: M.title });
    expect(plain(card.textContent)).not.toContain("of it");
    expect(plain(card.textContent)).not.toContain("on its");
  });

  it("a vessel's batches count, and plants and batches together read as one list", async () => {
    place({ month_minor: 900, passed_on: { month_minor: 900, lifetime_minor: 900, plants: 0, batches: 1 } });
    expect(plain((await screen.findByRole("region", { name: M.title })).textContent)).toContain(
      "All of it is on its 1 batch.",
    );
    expect(M.allOfIt(M.onIts(2, 1))).toBe("All of it is on its 2 plants and 1 batch.");
  });

  it("hides the line when it passed on to no plants and no batches", async () => {
    place({ month_minor: 900, passed_on: { month_minor: 0, lifetime_minor: 0, plants: 0, batches: 0 } });
    const card = await screen.findByRole("region", { name: M.title });
    expect(plain(card.textContent)).not.toContain("on its");
  });

  it("this month's parts, even when the month differs from all time", async () => {
    place({
      month_minor: 1413,
      lifetime_minor: 5810,
      passed_on: null,
      month_parts: [
        { part: "electricity", minor: 1236, detail: detail(["LED panel"], null) },
        { part: "shelf", minor: 177, detail: detail(["Part A"], null) },
      ],
    });
    const card = await screen.findByRole("region", { name: M.title });
    expect(plain(card.textContent)).toContain("Electricity 12,36 zł · Shelf 1,77 zł this month.");
  });

  it("hidden when nothing has cost anything", async () => {
    place({ month_minor: 0, lifetime_minor: 0, parts: [] });
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).startsWith("/api/costs/scope"))).toBe(true),
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("region", { name: M.title })).toBeNull();
  });
});

describe("Timeline money", () => {
  const ev = (id: string, kind: TimelineEvent["kind"], data: Record<string, unknown>): TimelineEvent => ({
    id,
    time: "2026-11-24T10:00:00Z",
    kind,
    data,
  });
  it("shows a cost on priced care and a green value on harvests", async () => {
    mockApi({ "GET /api/settings": { timezone: "UTC", currency: "PLN" } });
    renderAt(
      <TimelineList
        events={[
          ev("maintenance:m1", "maintenance", { kind: "reservoir_change", uses: [], cost_minor: 145 }),
          ev("maintenance:m2", "maintenance", { kind: "top_up", uses: [], cost_minor: null }),
          ev("harvest:h1", "harvest", { weight_g: 50, count: null, value_minor: 200 }),
          ev("harvest:h2", "harvest", { weight_g: 40, count: null, value_minor: null }),
        ]}
      />,
      { path: "/", url: "/" },
    );
    await waitFor(() => expect(screen.getAllByTestId("timeline-money")).toHaveLength(2));
    const [cost, value] = screen.getAllByTestId("timeline-money");
    expect(plain(cost!.textContent)).toBe("1,45 zł");
    expect(plain(value!.textContent)).toBe("+2,00 zł");
    expect(value).toHaveClass("money-in");
  });

  it("on a plant's history, care logged on its system costs its share", async () => {
    mockApi({ "GET /api/settings": { timezone: "UTC", currency: "PLN" } });
    renderAt(
      <TimelineList
        plant
        events={[
          ev("maintenance:m1", "maintenance", {
            kind: "reservoir_change",
            scope_type: "system",
            uses: [{ product_name: "Part A", amount: 40, unit: "ml" }],
            cost_minor: 36,
          }),
          ev("maintenance:m2", "maintenance", { kind: "prune", scope_type: "plant", uses: [], cost_minor: 5 }),
        ]}
      />,
      { path: "/", url: "/" },
    );
    const [shared, own] = await screen.findAllByRole("button");
    expect(plain(shared!.textContent)).toContain(`· ${M.itsShareTag}`);
    expect(plain(shared!.textContent)).toContain("0,36 zł");
    expect(plain(own!.textContent)).not.toContain(M.itsShareTag);
  });
});

describe("MoneyCard, a vessel's See in Costs", () => {
  it("opens its room and says so", async () => {
    mockApi({
      "GET /api/costs/scope": { ...BASIL_MONEY, gave_back_minor: 0, badge: null, month_parts: [], passed_on: null },
      "GET /api/settings": { timezone: "UTC", currency: "PLN" },
    });
    renderAt(
      <MoneyCard variant="place" scope={{ type: "vessel", id: "v1" }} room={{ id: "r1", name: "Grow tent" }} />,
      {
        path: "/vessels/:id",
        url: "/vessels/v1",
      },
    );
    expect(await screen.findByRole("link", { name: "See Grow tent in Costs" })).toHaveAttribute(
      "href",
      "/costs?room=r1",
    );
  });
});
