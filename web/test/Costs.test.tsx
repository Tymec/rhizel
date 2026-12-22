import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Costs } from "../src/pages/Costs";
import { settingsFixture } from "./fixtures";
import { mockApi, renderAt } from "./render";

beforeEach(() => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("pl-PL");
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

const plain = (s: string) => s.replace(/\s/g, " ");
const SUMMARY = {
  from: "2026-11-01",
  to: "2026-11-26",
  currency: "PLN",
  spent_minor: 44176,
  bought_minor: 39737,
  electricity_minor: 4439,
  kwh: 40.4,
  kwh_price: 1.1,
  grown_minor: 1980,
  grown: { grams: 120, pieces: 3 },
  by_kind: [
    { kind: "shelf", minor: 25139 },
    { kind: "other", minor: 11301 },
    { kind: "electricity", minor: 4439 },
    { kind: "plants_seeds", minor: 3297 },
  ],
  by_room: [
    { room_id: "r1", name: "Grow tent", minor: 30000 },
    { room_id: null, name: "No room", minor: 14176 },
  ],
  electricity: [
    { equipment_id: "e1", name: "LED panel", room: "Grow tent", watts: 45, hours_per_day: 16, kwh: 18.7, minor: 2059 },
  ],
  not_counted: [{ equipment_id: "e2", name: "Tower pump", reason: "watts", room_id: "r1" }],
  purchases: [
    {
      id: "p1",
      bought_on: "2026-11-14",
      shop: "Garden centre",
      total_minor: 18640,
      lines: 6,
      summary: "Pots, Soil 20 l, Perlite 5 l +3 more",
      has_receipt: true,
      where: { names: ["Monstera A", "Monstera B", "Monstera C"], packets: 0, shelf: 1, equipment: 0, general: 1 },
    },
    {
      id: "p3",
      bought_on: "2026-11-03",
      shop: "Online shop",
      total_minor: 3297,
      lines: 3,
      summary: "Basil seeds, Lettuce seeds, Chili seeds",
      has_receipt: false,
      where: { names: [], packets: 3, shelf: 0, equipment: 0, general: 0 },
    },
  ],
};

function setup(url = "/costs", summary: object = SUMMARY) {
  const calls = mockApi({
    "GET /api/costs/summary": () => summary,
    "GET /api/settings": { timezone: "UTC", currency: "PLN" },
  });
  const view = renderAt(<Costs />, { path: "/costs", url });
  return { calls, router: view.router };
}

describe("Costs switched off", () => {
  it("says so, and Enable turns it on", async () => {
    const user = userEvent.setup();
    let on = false;
    const calls = mockApi({
      "GET /api/costs/summary": () => SUMMARY,
      "GET /api/settings": () => settingsFixture({ currency: "PLN", extras: { costs: on } }),
      "PATCH /api/settings": (body: unknown) => {
        on = (body as { extras: { costs: boolean } }).extras.costs;
        return settingsFixture({ extras: { costs: on } });
      },
    });
    renderAt(<Costs />, { path: "/costs", url: "/costs" });
    expect(await screen.findByText("Costs is disabled")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Enable" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ extras: { costs: true } }));
    expect(await screen.findByText("441,76 zł")).toBeInTheDocument();
  });
});

describe("Costs", () => {
  it("the Not counted link names what is missing", async () => {
    setup("/costs", {
      ...SUMMARY,
      not_counted: [{ equipment_id: "e3", name: "Heat mat", reason: "hours", room_id: "r1" }],
    });
    expect(await screen.findByText(/Not counted: Heat mat \(hours missing\)/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add hours" })).toHaveAttribute("href", "/places/r1");
  });

  it("shows the totals, kinds in amount order and purchases", async () => {
    setup();
    expect(await screen.findByText("441,76 zł")).toBeInTheDocument();
    expect(screen.getByText("19,80 zł")).toBeInTheDocument();
    const kinds = screen.getAllByTestId("kind-row").map((r) => plain(r.textContent ?? ""));
    expect(kinds[0]).toContain("Shelf");
    expect(kinds[1]).toContain("Other");
    expect(kinds[3]).toContain("Plants & seeds");
    expect(screen.getByText(/Not counted: Tower pump \(watts missing\)/)).toBeInTheDocument();
    expect(screen.getByText("Garden centre")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add watts" })).toHaveAttribute("href", "/places/r1");
    // Purchase rows (board Main): where the lines went, and a clip for a receipt.
    expect(screen.getByText("14 Nov · 6 lines · Monstera A, B, C · Shelf · General")).toBeInTheDocument();
    expect(screen.getByText("3 Nov · 3 seed packets")).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: "Receipt" })).toHaveLength(1);
  });

  it("the range sheet shows each range's dates", async () => {
    setup();
    await screen.findByText("441,76 zł");
    await userEvent.click(screen.getByRole("button", { name: /This month/ }));
    expect(screen.getByRole("button", { name: /Last 3 months.* – /i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /This year.*\d{4}/ })).toBeInTheDocument();
  });

  it("Custom… then Show puts the dates in the URL", async () => {
    const { router } = setup();
    await screen.findByText("441,76 zł");
    await userEvent.click(screen.getByRole("button", { name: /This month/ }));
    await userEvent.click(screen.getByRole("button", { name: "Custom…" }));
    await userEvent.click(screen.getByRole("button", { name: "Show" }));
    const q = new URLSearchParams(router.state.location.search);
    expect(q.get("range")).toBe("custom");
    expect(q.get("from")).toBe("2026-11-01");
    expect(q.get("to")).toBe("2026-11-26");
  });

  it("Show is disabled when From is after To", async () => {
    setup();
    await screen.findByText("441,76 zł");
    await userEvent.click(screen.getByRole("button", { name: /This month/ }));
    await userEvent.click(screen.getByRole("button", { name: "Custom…" }));
    await userEvent.click(screen.getByRole("button", { name: /^From/ }));
    await userEvent.click(screen.getByRole("button", { name: "Today" }));
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await userEvent.click(screen.getByRole("button", { name: /^To/ }));
    await userEvent.click(screen.getByRole("button", { name: "A week ago" }));
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: "Show" })).toBeDisabled();
  });

  it("By room switches the list", async () => {
    setup();
    await screen.findByText("441,76 zł");
    await userEvent.click(screen.getByRole("button", { name: "By room" }));
    expect(screen.getByText("Grow tent", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("No room")).toBeInTheDocument();
    expect(screen.queryByText("Shelf")).toBeNull();
  });

  it("picking Last month sets ?range=last_month and refetches", async () => {
    const { calls, router } = setup();
    await screen.findByText("441,76 zł");
    await userEvent.click(screen.getByRole("button", { name: /This month/ }));
    await userEvent.click(screen.getByRole("button", { name: /Last month/ }));
    await waitFor(() => expect(router.state.location.search).toBe("?range=last_month"));
    await waitFor(() => expect(calls.filter((c) => c.path === "/api/costs/summary").length).toBeGreaterThanOrEqual(2));
  });

  it("a custom range sends its dates", async () => {
    const urls: string[] = [];
    mockApi({
      "GET /api/costs/summary": (_b: unknown, u: URL) => {
        urls.push(u.search);
        return SUMMARY;
      },
      "GET /api/purchases": () => [],
      "GET /api/settings": { timezone: "UTC", currency: "PLN" },
    });
    renderAt(<Costs />, { path: "/costs", url: "/costs?range=custom&from=2026-10-05&to=2026-10-20" });
    await screen.findByText("441,76 zł");
    expect(urls[0]).toContain("preset=custom");
    expect(urls[0]).toContain("from=2026-10-05");
    expect(urls[0]).toContain("to=2026-10-20");
  });

  it("no kWh price shows kWh only and the hint", async () => {
    setup("/costs", { ...SUMMARY, kwh_price: null, electricity_minor: 0 });
    const link = await screen.findByRole("link", { name: "Set a price per kWh" });
    expect(link).toHaveAttribute("href", "/settings/money");
  });

  it("an empty range shows zeros and the hint", async () => {
    setup("/costs", {
      ...SUMMARY,
      spent_minor: 0,
      bought_minor: 0,
      electricity_minor: 0,
      kwh: 0,
      grown_minor: 0,
      grown: { grams: 0, pieces: 0 },
      by_kind: [],
      by_room: [],
      electricity: [],
      not_counted: [],
      purchases: [],
    });
    expect(await screen.findByText("Nothing bought in this time.")).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).toBeNull();
  });

  it("add and rows set ?purchase", async () => {
    const { router } = setup();
    await screen.findByText("441,76 zł");
    await userEvent.click(screen.getByRole("button", { name: "Add purchase" }));
    expect(router.state.location.search).toContain("purchase=new");
    await userEvent.click(screen.getByText("Garden centre"));
    expect(router.state.location.search).toContain("purchase=p1");
  });
});

const ROOM = {
  ...SUMMARY,
  spent_minor: 10340,
  by_room: [],
  place: { id: "r1", name: "Grow tent", all_minor: 44176, no_room_minor: 28436 },
  purchases: [{ ...SUMMARY.purchases[0], part_minor: 4800 }],
};
const SYSTEM = {
  from: "2026-11-01",
  to: "2026-11-26",
  currency: "PLN",
  place: { id: "s1", name: "Tote A", room_id: "r1", room: "Grow tent" },
  total_minor: 1540,
  passed_on: { minor: 1540, plants: 6 },
  kwh: 8,
  kwh_price: 1.1,
  grown_minor: 0,
  grown: { grams: 0, pieces: 0 },
  parts: [{ part: "electricity", minor: 1540 }],
  electricity: [{ equipment_id: "e1", name: "LED panel", kind: "light", minor: 1540, kwh: 8, also: ["Tray 2"] }],
  used: [{ key: "u1", name: "Part A", uses: 6, bought_on: null, minor: 300 }],
  not_counted: [],
};

describe("Costs for one place", () => {
  it("a room: its chip, its part of a purchase, no room switch, and the chip clears keeping the range", async () => {
    const user = userEvent.setup();
    let asked = "";
    mockApi({
      "GET /api/costs/summary": (_: unknown, url: URL) => {
        asked = url.search;
        return ROOM;
      },
      "GET /api/settings": { timezone: "UTC", currency: "PLN" },
    });
    const { router } = renderAt(<Costs />, { path: "/costs", url: "/costs?room=r1&range=last_month" });
    const chip = await screen.findByRole("button", { name: "Clear Grow tent" });
    expect(asked).toContain("room=r1");
    expect(plain(document.body.textContent ?? "")).toContain("of 441,76 zł in all rooms");
    expect(plain(document.body.textContent ?? "")).toContain("of 186,40 zł");
    expect(screen.queryByRole("button", { name: "By room" })).not.toBeInTheDocument();
    expect(screen.getByText(/count in the room they're in today/)).toBeInTheDocument();
    await user.click(chip);
    await waitFor(() => expect(router.state.location.search).toBe("?range=last_month"));
    // The chip is gone: the keyboard's place moves to the range, which stays.
    expect(screen.getByRole("button", { name: /Last month/ })).toHaveFocus();
  });

  it("this month: no note about past months, and no Electricity heading over nothing", async () => {
    const month = new Date().toISOString().slice(0, 7);
    setup("/costs?room=r1", { ...ROOM, from: `${month}-01`, to: `${month}-01`, electricity: [], not_counted: [] });
    await screen.findByRole("button", { name: "Clear Grow tent" });
    expect(screen.queryByText(/count in the room they're in today/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Electricity" })).not.toBeInTheDocument();
  });

  it("a room with nothing in the range offers the two ways out", async () => {
    const { router } = setup("/costs?room=r1", {
      ...ROOM,
      spent_minor: 0,
      grown_minor: 0,
      electricity: [],
      purchases: [],
      not_counted: [],
    });
    expect(await screen.findByText("Nothing spent in Grow tent in this time.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show all rooms" })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "All time" }));
    await waitFor(() => expect(router.state.location.search).toBe("?room=r1&range=all"));
    expect(screen.getByRole("button", { name: /All time/ })).toHaveFocus();
  });

  it("a system: cost to run, not part of Spent, and a way to its room", async () => {
    mockApi({
      "GET /api/costs/system/s1": () => SYSTEM,
      "GET /api/settings": { timezone: "UTC", currency: "PLN" },
    });
    renderAt(<Costs />, { path: "/costs", url: "/costs?system=s1" });
    expect(await screen.findByText("All of it is on its 6 plants.")).toBeInTheDocument();
    expect((await screen.findAllByText("Cost to run")).length).toBeGreaterThan(0);
    expect(screen.getByText("Its share: also lights Tray 2")).toBeInTheDocument();
    expect(screen.getByText("Purchases are listed for rooms and the whole home.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See Grow tent" })).toHaveAttribute("href", "/costs?room=r1");
  });

  it("a place that was deleted says so", async () => {
    const user = userEvent.setup();
    mockApi({ "GET /api/settings": { timezone: "UTC", currency: "PLN" } });
    const view = renderAt(<Costs />, { path: "/costs", url: "/costs?system=gone" });
    expect(await screen.findByText("That system isn't there any more.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all rooms" }));
    await waitFor(() => expect(view.router.state.location.search).toBe(""));
  });
});
