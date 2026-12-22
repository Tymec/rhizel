import { addDays } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { useDueCount } from "../src/components/navItems";
import { More } from "../src/pages/More";
import { Today } from "../src/pages/Today";
import { strings } from "../src/strings";
import { SYS_ID } from "./fixtures";
import { mockApi, renderAt } from "./render";

afterEach(() => {
  localStorage.clear();
});

// The mocked settings use UTC, so "today" must be the UTC day too.
const today = new Date().toLocaleDateString("sv", { timeZone: "UTC" });
const task = (id: string, kind: string, lateDays: number) => ({
  id,
  kind,
  text: null,
  scope: { type: "system", id: SYS_ID, name: "DWC tote A", room: "Spare room" },
  due: addDays(today, -lateDays),
  state: "overdue",
  late_days: lateDays,
  hint: null,
  litres: null,
  source: "rule",
});
const TRAYS = task("rule:trays", "check_trays", 3);
const MIST = task("rule:mist", "mist", 3);
const FEED = task("rule:feed", "feed", 3);

function setup(away: { from: string; until: string } | null, tasks: ReturnType<typeof task>[]) {
  let list = tasks;
  const calls = mockApi({
    "GET /api/tasks": () => list,
    "GET /api/settings": { timezone: "UTC", away },
    "GET /api/care/status": [],
    "GET /api/maintenance": [],
    "GET /api/readings/latest": {},
    "DELETE /api/away": { timezone: "UTC", away: null },
    "POST /api/tasks/catch-up": (body: { skip: string[] }) => {
      list = list.filter((t) => !body.skip.includes(t.id));
      return { group_id: "g1", skipped: body.skip, gone: [] };
    },
  });
  renderAt(<Today />, { path: "/", url: "/" });
  return calls;
}

const paused = () => screen.getByText(strings.away.pausedFold).closest("details")!;

describe("away mode on Today", () => {
  it("folds the tasks away, leaves the tray check in To do, and ends early", async () => {
    const calls = setup({ from: addDays(today, -2), until: addDays(today, 4) }, [TRAYS, MIST, FEED]);
    const todo = await screen.findByRole("region", { name: strings.today.todo });
    await screen.findByText(strings.away.pausedFold);
    expect(within(todo).getAllByRole("button", { name: strings.today.more })).toHaveLength(1);
    expect(within(todo).getByText(/trays/i)).toBeTruthy();
    expect(within(paused()).queryByText(/trays/i)).toBeNull();
    expect(paused().textContent).toContain(strings.away.taskCount(2));
    await userEvent.click(screen.getByRole("button", { name: strings.away.back }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/away")).toBe(true));
  });
});

describe("a problem a sensor found, while away", () => {
  it("low water stays in To do; pH and EC off target fold away", async () => {
    const found = (id: string, kind: string) => ({ ...task(id, kind, 1), source: "reading" });
    setup({ from: addDays(today, -2), until: addDays(today, 4) }, [
      found("0b0c", "top_up"),
      found("0b0d", "ph_adjust"),
      found("0b0e", "ec_adjust"),
      FEED,
    ]);
    await screen.findByText(strings.away.pausedFold);
    expect(screen.getByText(strings.away.cardText)).toBeTruthy();
    expect(paused().textContent).toContain(strings.away.taskCount(3));
    const todo = screen.getByRole("region", { name: strings.today.todo });
    expect(within(todo).getAllByRole("button", { name: strings.today.more })).toHaveLength(1);
  });
});

describe("the Today badge, while away", () => {
  const Badge = () => <p data-testid="due">{useDueCount()}</p>;
  it.each([
    [{ from: addDays(today, -2), until: addDays(today, 4) }, "2"],
    [null, "4"],
  ])("counts only what stays", async (away, n) => {
    mockApi({
      "GET /api/auth/me": { authenticated: true },
      "GET /api/tasks": [
        TRAYS,
        FEED,
        { ...task("0b0c", "top_up", 1), source: "reading" },
        { ...task("0b0d", "ph_adjust", 1), source: "reading" },
      ],
      "GET /api/settings": { timezone: "UTC", away },
    });
    renderAt(<Badge />, { path: "/", url: "/" });
    await waitFor(() => expect(screen.getByTestId("due").textContent).toBe(n));
  });
});

describe("catch up", () => {
  it("after away mode: ticks the light ones, never offers the tray check", async () => {
    const calls = setup({ from: addDays(today, -6), until: addDays(today, -1) }, [TRAYS, MIST, FEED]);
    await screen.findByText(strings.away.welcomeTitle);
    await userEvent.click(screen.getByRole("button", { name: strings.catchUp.title }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getAllByRole("checkbox")).toHaveLength(2);
    expect(within(sheet).queryByText(/trays/i)).toBeNull();
    await userEvent.click(within(sheet).getByRole("button", { name: strings.catchUp.skip(1) }));
    await waitFor(() => expect(calls.find((c) => c.path === "/api/tasks/catch-up")?.body).toBeTruthy());
    expect((calls.find((c) => c.path === "/api/tasks/catch-up")!.body as { skip: string[] }).skip).toEqual([
      "rule:mist",
    ]);
    // Dealt with: the welcome goes and what stayed is back in To do.
    await waitFor(() => expect(screen.queryByText(strings.away.welcomeTitle)).toBeNull());
  });

  it("Show them all after a trip shows them, even with a pile of late tasks", async () => {
    const pile = Array.from({ length: 12 }, (_, i) => task(`rule:${i}`, "mist", i === 0 ? 9 : 3));
    setup({ from: addDays(today, -14), until: addDays(today, -1) }, pile);
    await screen.findByText(strings.away.welcomeTitle);
    await userEvent.click(screen.getByRole("button", { name: strings.away.showAll }));
    expect(screen.queryByText(strings.away.welcomeTitle)).toBeNull();
    expect(screen.queryByText(strings.away.late(12))).toBeNull();
    const todo = screen.getByRole("region", { name: strings.today.todo });
    expect(within(todo).getAllByRole("button", { name: strings.today.more })).toHaveLength(12);
  });

  it("keeps the focus on a line that moves to the other section", async () => {
    setup({ from: addDays(today, -6), until: addDays(today, -1) }, [MIST, FEED]);
    await userEvent.click(await screen.findByRole("button", { name: strings.catchUp.title }));
    const box = () => within(screen.getByRole("dialog")).getByRole("checkbox", { name: /mist/i });
    await userEvent.click(box());
    expect((box() as HTMLInputElement).checked).toBe(false);
    expect(document.activeElement).toBe(box());
  });

  it("is offered without away mode only for ten late tasks, the oldest over a week", async () => {
    const pile = (n: number, oldest: number) =>
      Array.from({ length: n }, (_, i) => task(`rule:${i}`, "mist", i === 0 ? oldest : 2));
    setup(null, pile(10, 8));
    expect(await screen.findByText(strings.away.late(10))).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: strings.away.showAll }));
    expect(screen.queryByText(strings.away.late(10))).toBeNull();
  });

  it.each([
    [9, 8],
    [10, 7],
  ])("is not offered for %i late tasks, the oldest %i days", async (n, oldest) => {
    setup(
      null,
      Array.from({ length: n }, (_, i) => task(`rule:${i}`, "mist", i === 0 ? oldest : 2)),
    );
    await screen.findByRole("region", { name: strings.today.todo });
    expect(screen.queryByRole("button", { name: strings.catchUp.title })).toBeNull();
  });
});

describe("turning away mode on", () => {
  it("from More, with the last day away", async () => {
    const calls = mockApi({
      "GET /api/settings": { timezone: "UTC", away: null },
      "PUT /api/away": { timezone: "UTC" },
    });
    renderAt(<More />, { path: "/more", url: "/more" });
    await userEvent.click(await screen.findByRole("button", { name: new RegExp(strings.away.title) }));
    await userEvent.click(await screen.findByRole("button", { name: strings.away.start }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ until: addDays(today, 7) }));
  });
});
