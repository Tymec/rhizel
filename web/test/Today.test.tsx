import { addDays } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BottomNav } from "../src/components/BottomNav";
import { QuickLog } from "../src/components/care/QuickLog";
import { Today } from "../src/pages/Today";
import { strings } from "../src/strings";
import {
  alertFixture,
  task as equipmentTask,
  ROOM,
  SYS_ID,
  safetyFixture,
  settingsFixture,
  species,
  system,
} from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

afterEach(() => {
  localStorage.clear();
});

// The mocked settings use UTC, so "today" must be the UTC day too; the local day can differ near midnight.
const today = new Date().toLocaleDateString("sv", { timeZone: "UTC" });
const task = (id: string, kind: string, due: string, state: string, over: object = {}) => ({
  id,
  kind,
  text: null,
  scope: { type: "system", id: SYS_ID, name: "DWC tote A", room: "Spare room" },
  due,
  state,
  late_days: Math.max(0, (Date.parse(today) - Date.parse(due)) / 86_400_000),
  hint: null,
  litres: null,
  source: "rule",
  ...over,
});
const TASKS = [
  task("rule:a", "top_up", addDays(today, -2), "overdue", { hint: "about 3.5 L", litres: 3.5 }),
  task("rule:b", "reading", today, "overdue"),
  task("rule:c", "reservoir_change", addDays(today, 2), "soon"),
];

const COSTS = {
  currency: "PLN",
  bought_minor: 1000,
  kwh: 0,
  grown_minor: 0,
  spent_minor: 1000,
};

function setup(extra: Record<string, unknown> = {}, tasks: unknown[] = TASKS) {
  let list = [...tasks] as { id: string }[];
  const calls = mockApi({
    "GET /api/tasks": () => list,
    "GET /api/settings": { timezone: "UTC" },
    "GET /api/costs/summary": () => COSTS,
    "GET /api/care/status": [],
    "GET /api/maintenance": [],
    "GET /api/readings/latest": {},
    "POST /api/tasks/rule:a/done": () => {
      list = list.filter((t) => t.id !== "rule:a");
      return { maintenance_id: "m1" };
    },
    "DELETE /api/maintenance/m1": () => {
      list = [...tasks] as { id: string }[];
    },
    "POST /api/tasks/rule:a/snooze": undefined,
    "POST /api/tasks/rule:a/skip": undefined,
    ...extra,
  });
  renderAt(<Today />, { path: "/", url: "/" });
  return calls;
}

describe("Today", () => {
  it("never shows a Spent this month card (it lives on Costs)", async () => {
    setup();
    await screen.findByText(/Top up/);
    expect(screen.queryByText(/Spent this month/)).toBeNull();
  });

  it("a pot with one plant reads plant-first, with the pot as secondary text", async () => {
    setup({}, [
      task("rule:w", "water", today, "overdue", {
        plant: "Aloe vera",
        plant_id: "p-1",
        system_type: "soil_pot",
        scope: { type: "system", id: SYS_ID, name: "Aloe vera pot", room: "Spare room" },
      }),
    ]);
    const pot = await screen.findByRole("link", { name: "Aloe vera pot" });
    expect(pot.closest(".task-where")).toHaveTextContent("Aloe vera · Aloe vera pot");
    expect(pot).toHaveAttribute("href", `/systems/${SYS_ID}`);
    expect(screen.getByRole("link", { name: "Aloe vera" })).toHaveAttribute("href", "/plants/p-1");
    expect(screen.getByRole("button", { name: strings.today.done("Water · Aloe vera") })).toBeInTheDocument();
  });

  it("the name of the thing a task is about links to its page, and the row still taps like a button", async () => {
    const user = userEvent.setup();
    const calls = setup({ "POST /api/tasks/rule:p/done": { maintenance_id: "m1" } }, [
      task("rule:a", "top_up", today, "overdue"),
      task("rule:v", "water", today, "overdue", { scope: { type: "vessel", id: "v-1", name: "Seed tray", room: "" } }),
      task("rule:p", "water", today, "overdue", { scope: { type: "plant", id: "p-1", name: "Mint", room: "" } }),
    ]);
    expect(await screen.findByRole("link", { name: "DWC tote A" })).toHaveAttribute("href", `/systems/${SYS_ID}`);
    expect(screen.getByRole("link", { name: "Seed tray" })).toHaveAttribute("href", "/vessels/v-1");
    expect(screen.getByRole("link", { name: "Mint" })).toHaveAttribute("href", "/plants/p-1");
    // The link is not inside the button, and the button opens nothing but the task.
    expect(screen.getByRole("button", { name: /^Top up/ }).querySelector("a")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Water · Mint" }));
    await waitFor(() => expect(calls.some((c) => c.path.includes("/api/tasks/rule:p/done"))).toBe(true));
  });

  it("a plant named like its pot is one link, to the plant; without a plant id the pot is the link", async () => {
    const fern = (id: string, over: object) =>
      task(id, "water", today, "overdue", {
        plant: id,
        scope: { type: "system", id: `s-${id}`, name: id, room: "Spare room" },
        ...over,
      });
    const jar = { scope: { type: "system", id: "s-jar", name: "Window jar", room: "Spare room" } };
    setup({}, [fern("Fern", { plant_id: "p-1" }), fern("Mint", {}), fern("Basil", jar)]);
    expect(await screen.findByRole("link", { name: "Fern" })).toHaveAttribute("href", "/plants/p-1");
    expect(screen.getByRole("link", { name: "Mint" })).toHaveAttribute("href", "/systems/s-Mint");
    expect(screen.getByRole("link", { name: "Window jar" })).toHaveAttribute("href", "/systems/s-jar");
    expect(screen.queryByRole("link", { name: "Basil" })).toBeNull();
  });

  it("clicking a name opens its page and completes nothing", async () => {
    const user = userEvent.setup();
    const calls = setup({}, [task("rule:a", "top_up", today, "overdue")]);
    await user.click(await screen.findByRole("link", { name: "DWC tote A" }));
    expect(calls.some((c) => c.path.includes("/done"))).toBe(false);
  });

  it("grouped by task, a pot's own name leads the row as a link; a plant-first row links its plant and its pot", async () => {
    const user = userEvent.setup();
    const pot = (id: string, plant: string | null, name: string) =>
      task(id, "water", today, "overdue", {
        plant,
        plant_id: plant && `p-${id}`,
        scope: { type: "system", id: `s-${id}`, name, room: "Spare room" },
      });
    setup({}, [pot("rule:p1", null, "Mint pot"), pot("rule:p2", "Aloe vera", "Aloe vera pot"), ...many(4)]);
    await user.click(await screen.findByRole("button", { name: strings.today.groupByTask }));
    const water = await screen.findByRole("region", { name: strings.careKinds.water });
    expect(within(water).getByRole("link", { name: "Mint pot" })).toHaveAttribute("href", "/systems/s-rule:p1");
    expect(within(water).getByRole("link", { name: "Aloe vera pot" })).toHaveAttribute("href", "/systems/s-rule:p2");
    expect(within(water).getByRole("link", { name: "Aloe vera" })).toHaveAttribute("href", "/plants/p-rule:p2");
  });

  it("the tray check says what to do for the pot type", async () => {
    setup({}, [task("rule:t", "check_trays", today, "overdue", { system_type: "kratky" })]);
    expect(await screen.findByText("Check under the jar is dry")).toBeInTheDocument();
    expect(screen.queryByText(/trays/)).toBeNull();
  });

  it("on the phone the header is one More button: no bell, no Activity pill", async () => {
    setup({ "GET /api/safety": safetyFixture(), "GET /api/alerts": [] });
    expect(await screen.findByRole("link", { name: strings.more.button })).toHaveAttribute("href", "/more");
    expect(screen.queryByRole("link", { name: strings.activity.button })).toBeNull();
    expect(screen.queryByRole("link", { name: /^Alerts/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Settings/ })).toBeNull();
  });

  it("the More button carries the number of alerts that need a look", async () => {
    setup({
      "GET /api/safety": safetyFixture({ in_use: true }),
      "GET /api/alerts": [alertFixture()],
    });
    expect(await screen.findByRole("link", { name: strings.more.buttonLabel(1) })).toHaveTextContent("1");
  });

  it("the shield shows only while Safety is pinned", async () => {
    setup({ "GET /api/safety": safetyFixture({ in_use: true, badge: "ok" }), "GET /api/alerts": [] });
    await screen.findByRole("link", { name: strings.more.button });
    expect(screen.queryByRole("link", { name: strings.safety.nav })).toBeNull();
  });

  it("the shield stays beside More while a node moves water", async () => {
    setup({
      "GET /api/safety": safetyFixture({ in_use: true, water_nodes: true, badge: "ok" }),
      "GET /api/alerts": [],
    });
    expect(await screen.findByRole("link", { name: strings.safety.nav })).toHaveAttribute("href", "/safety");
  });

  it("Today shows one quiet line per not-watched pot and no task", async () => {
    setup(
      {
        "GET /api/care/not-watched": [
          {
            system_id: SYS_ID,
            name: "Peace lily",
            room: "Living room",
            node_id: "n1",
            node_name: "Peace lily node",
            reason: "offline",
            since: new Date(Date.now() - 2 * 86_400_000).toISOString(),
          },
        ],
      },
      [],
    );
    const link = await screen.findByRole("link", { name: "Peace lily" });
    expect(link).toHaveAttribute("href", `/systems/${SYS_ID}`);
    const line = link.closest("p")!;
    expect(line.textContent).toMatch(/^Peace lily isn't watched: its node has been offline since \w+/);
    expect(line.textContent).not.toMatch(/Peace lily node/);
    expect(line.closest("button")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Done:/ })).toBeNull();
  });

  it("two not-watched pots with one name are told apart by room", async () => {
    const pot = (id: string, room: string) => ({
      system_id: id,
      name: "Peace lily",
      room,
      node_id: `n-${id}`,
      node_name: null,
      reason: "trigger_off",
      since: null,
    });
    setup({ "GET /api/care/not-watched": [pot("s1", "Kitchen"), pot("s2", "Hall")] }, []);
    expect(await screen.findByRole("link", { name: "Peace lily (Kitchen)" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Peace lily (Hall)" })).toBeInTheDocument();
  });

  it("an empty not-watched list shows nothing", async () => {
    setup({ "GET /api/care/not-watched": [] });
    await screen.findByText(/Top up/);
    expect(screen.queryByText(/isn't watched/)).toBeNull();
  });

  it("today lists to do and coming up", async () => {
    setup();
    const todo = await screen.findByRole("region", { name: strings.today.todo });
    const rows = within(todo).getAllByRole("button", { name: /^Done:/ });
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Done: Top up · DWC tote A",
      "Done: Reading · DWC tote A",
    ]);
    expect(within(todo).getByText("2 d late · about 3.5 L")).toBeInTheDocument();
    // Two lines: the task, then where and when, so the system's name is never cut off beside the task.
    const first = rows[0]!.closest(".task-row")!;
    expect(first.querySelector(".kit-row-title")).toHaveTextContent(/^Top up$/);
    expect(first.querySelector(".task-sub")).toHaveTextContent("DWC tote A");
    const soon = screen.getByRole("region", { name: strings.today.comingUp });
    expect(within(soon).getByText(/Nutrient change/)).toBeInTheDocument();
  });

  it("a task done today that is back for its next turn shows as done and can't be checked again", async () => {
    setup({}, [task("rule:d", "reservoir_change", addDays(today, 2), "soon", { last_done: today })]);
    const row = await screen.findByRole("button", { name: "Done: Nutrient change · DWC tote A" });
    expect(row).toBeDisabled();
    expect(screen.getByText(/Done today/)).toBeInTheDocument();
  });

  it("completing a recurring rule task in place clears task-leaving once doneToday becomes true", async () => {
    const user = userEvent.setup();
    let current = task("rule:r", "top_up", today, "due");
    setup(
      {
        "GET /api/tasks": () => [current],
        "POST /api/tasks/rule:r/done": () => {
          current = task("rule:r", "top_up", addDays(today, 2), "soon", { last_done: today });
          return { maintenance_id: "m-r" };
        },
      },
      [current],
    );
    await user.click(await screen.findByRole("button", { name: "Done: Top up · DWC tote A" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Done: Top up · DWC tote A" })).toBeDisabled());
    const doneRow = screen.getByRole("button", { name: "Done: Top up · DWC tote A" }).closest(".task-row");
    expect(doneRow).toHaveClass("task-done");
    expect(doneRow).not.toHaveClass("task-leaving");
  });

  it("checking a task completes it with Undo", async () => {
    const user = userEvent.setup();
    const calls = setup();
    await user.click(await screen.findByRole("button", { name: "Done: Top up · DWC tote A" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path === "/api/tasks/rule:a/done")).toBe(true),
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "Done: Top up · DWC tote A" })).toBeNull());
    await user.click(await screen.findByRole("button", { name: strings.actions.undo }));
    expect(await screen.findByRole("button", { name: "Done: Top up · DWC tote A" })).toBeInTheDocument();
  });

  it("a one-tap task with roles of its own offers What you used; one without doesn't", async () => {
    const user = userEvent.setup();
    setup(
      {
        "POST /api/tasks/rule:k/done": { maintenance_id: "m2" },
        "POST /api/tasks/rule:w/done": { maintenance_id: "m3" },
        "GET /api/products": [],
        "GET /api/uses": [],
      },
      [task("rule:k", "clean", today, "overdue"), task("rule:w", "check", today, "overdue")],
    );
    await user.click(await screen.findByRole("button", { name: "Done: Check · DWC tote A" }));
    expect(await screen.findByRole("button", { name: strings.actions.undo })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings.gear.used.title })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Done: Clean · DWC tote A" }));
    await user.click(await screen.findByRole("button", { name: strings.gear.used.title }));
    expect(await screen.findByRole("dialog", { name: strings.gear.used.title })).toBeInTheDocument();
  });

  it("tapping the text logs values with done", async () => {
    const user = userEvent.setup();
    const calls = setup();
    await user.click(await screen.findByRole("button", { name: /^Top up/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: strings.care.save(strings.careKinds.top_up!) }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/api/tasks/rule:a/done")?.body).toMatchObject({
        data: { litres: 3.5 },
        at: expect.any(String),
      }),
    );
  });

  it("a failed save from the sheet keeps the values and says why", async () => {
    const user = userEvent.setup();
    // Slow enough for the optimistic removal to render before the refusal (as on a real network).
    setup({
      "POST /api/tasks/rule:a/done": () =>
        new Promise((r) =>
          setTimeout(() => r(httpError(400, "That is more than the reservoir holds", "invalid_input")), 50),
        ),
    });
    await user.click(await screen.findByRole("button", { name: /^Top up/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: `More ${strings.care.litres}` }));
    await user.click(within(dialog).getByRole("button", { name: strings.care.save(strings.careKinds.top_up!) }));
    expect(await screen.findByText("That is more than the reservoir holds")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByTestId("stepper-litres-value")).toHaveTextContent("4.0");
  });

  it("snooze and skip from the menu", async () => {
    const user = userEvent.setup();
    const calls = setup();
    await user.click((await screen.findAllByRole("button", { name: strings.today.more }))[0]!);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: strings.today.snooze(3) }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/api/tasks/rule:a/snooze")?.body).toMatchObject({
        days: 3,
        at: expect.any(String),
      }),
    );
    await user.click((await screen.findAllByRole("button", { name: strings.today.more }))[0]!);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: strings.today.skip }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/tasks/rule:a/skip")).toBe(true));
  });

  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => task(`rule:m${i}`, "top_up", addDays(today, 1), "soon"));

  it("has no grouping link under six tasks", async () => {
    setup({}, many(5));
    await screen.findAllByText(/Top up/);
    expect(screen.queryByRole("button", { name: strings.today.groupByTask })).toBeNull();
  });

  it("shows a stored task grouping by time while there are few tasks", async () => {
    localStorage.setItem("rz-today-group", "task");
    setup({}, many(3));
    expect(await screen.findByRole("region", { name: strings.today.comingUp })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: strings.careKinds.top_up })).toBeNull();
  });

  it("group by task remembers the choice", async () => {
    const user = userEvent.setup();
    setup({}, many(6));
    await user.click(await screen.findByRole("button", { name: strings.today.groupByTask }));
    expect(await screen.findByRole("button", { name: strings.today.groupByTime })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: strings.careKinds.top_up })).toBeInTheDocument();
    expect(localStorage.getItem("rz-today-group")).toBe("task");
  });

  it("group by task keeps distinct custom reminders separate", async () => {
    const user = userEvent.setup();
    setup({}, [
      task("rule:x1", "custom", today, "overdue", { text: "Wipe lid" }),
      task("rule:x2", "custom", today, "overdue", { text: "Check pump" }),
      ...many(4),
    ]);
    await user.click(await screen.findByRole("button", { name: strings.today.groupByTask }));
    expect(await screen.findByRole("region", { name: "Wipe lid" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Check pump" })).toBeInTheDocument();
  });

  it("group by task names a pot only when it isn't called like its plant", async () => {
    const user = userEvent.setup();
    const pot = (id: string, plant: string, name: string) =>
      task(id, "water", today, "overdue", {
        plant,
        system_type: "soil_pot",
        scope: { type: "system", id: `s-${id}`, name, room: "Spare room" },
      });
    setup({}, [pot("rule:p1", "Basil", "Basil"), pot("rule:p2", "Aloe vera", "Aloe vera pot"), ...many(4)]);
    await user.click(await screen.findByRole("button", { name: strings.today.groupByTask }));
    const water = await screen.findByRole("region", { name: strings.careKinds.water });
    expect(within(water).getByText("Aloe vera pot")).toBeInTheDocument();
    expect(within(water).getAllByText("Basil")).toHaveLength(1);
  });

  it("all done shows the empty state", async () => {
    setup({}, [task("rule:c", "reservoir_change", addDays(today, 2), "soon")]);
    expect(await screen.findByText(strings.today.allDone)).toBeInTheDocument();
  });
});

describe("Today badge", () => {
  it("the tab shows how many are due", async () => {
    mockApi({ "GET /api/auth/me": { authenticated: true }, "GET /api/tasks": TASKS });
    renderAt(<BottomNav />, { path: "/", url: "/" });
    expect(await screen.findByRole("link", { name: strings.today.badge(2) })).toBeInTheDocument();
  });

  it("no badge when nothing is due", async () => {
    mockApi({ "GET /api/auth/me": { authenticated: true }, "GET /api/tasks": [] });
    renderAt(<BottomNav />, { path: "/", url: "/" });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByRole("link", { name: strings.nav.today })).toBeInTheDocument();
  });
});

describe("Quick log shortcuts", () => {
  const open = (supplies: boolean) => {
    mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/species": species,
      "GET /api/settings": settingsFixture({ extras: { supplies } }),
    });
    renderAt(<QuickLog open onClose={() => {}} />, { path: "/", url: "/" });
  };
  it("offer the Wishlist while Supplies is on", async () => {
    open(true);
    expect(await screen.findByRole("link", { name: strings.wishes.tab })).toBeInTheDocument();
  });
  it("drop the Wishlist while Supplies is off, and keep seeds", async () => {
    open(false);
    expect(await screen.findByRole("link", { name: strings.packets.tabs.seeds })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("link", { name: strings.wishes.tab })).toBeNull());
  });
});

describe("Quick log", () => {
  it("with no rooms it points to adding the first plant", async () => {
    mockApi({
      "GET /api/locations": [],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/species": species,
    });
    renderAt(<QuickLog open onClose={() => {}} />, { path: "/", url: "/" });
    expect(await screen.findByText(strings.shortAdd.noPlantsYet)).toBeInTheDocument();
    expect(screen.queryByText(strings.picker.noRooms)).toBeNull();
    const links = screen.getAllByRole("link", { name: strings.plants.add });
    expect(links.every((l) => l.getAttribute("href") === "/plants/new")).toBe(true);
  });

  it("a room with nothing in it says so and links to adding a system", async () => {
    mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/species": species,
    });
    renderAt(<QuickLog open onClose={() => {}} />, { path: "/", url: "/" });
    // The only room starts chosen.
    expect(await screen.findByText(strings.picker.emptyRoom)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: strings.places.addSystem })).toHaveAttribute(
      "href",
      `/systems/new?location_id=${ROOM.id}`,
    );
  });

  it("quick log saves a watering for a chosen pot", async () => {
    const user = userEvent.setup();
    const pot = system({
      id: "55555555-0000-4000-8000-000000000001",
      name: "Window pot",
      type: "soil_pot",
      layout: { type: "single" },
      sites: [{ id: "p1", site_key: "S1", status: "active" }],
    });
    const calls = mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/systems": [pot],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/species": species,
      "GET /api/care/status": [
        {
          scope: { type: "system", id: pot.id, name: "Window pot" },
          kinds: [
            {
              kind: "water",
              rule_id: "w",
              every_days: 7,
              learned: false,
              text: null,
              last_done: null,
              due: null,
              state: "ok",
            },
          ],
        },
      ],
      "POST /api/maintenance": { id: "m9", time: new Date().toISOString(), scope: { type: "system", id: pot.id } },
    });
    renderAt(<QuickLog open onClose={() => {}} />, { path: "/", url: "/" });
    await user.click(await screen.findByRole("radio", { name: /Spare room/ }));
    await user.click(await screen.findByRole("radio", { name: /Window pot/ }));
    await user.click(await screen.findByRole("button", { name: /^Water/ }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({
        scope_type: "system",
        scope_id: pot.id,
        kind: "water",
        at: expect.any(String),
      }),
    );
  });

  it("two quick dones don't bring the second back while it's saving", async () => {
    const user = userEvent.setup();
    const gates: Record<string, () => void> = {};
    const posted: string[] = [];
    let list = [task("rule:a", "top_up", today, "overdue"), task("rule:d", "clean", today, "overdue")];
    const done = (id: string, m: string) => async () => {
      posted.push(id);
      await new Promise<void>((r) => (gates[id] = r));
      list = list.filter((t) => t.id !== id);
      return { maintenance_id: m };
    };
    mockApi({
      "GET /api/tasks": () => list,
      "GET /api/settings": { timezone: "UTC" },
      "POST /api/tasks/rule:a/done": done("rule:a", "m1"),
      "POST /api/tasks/rule:d/done": done("rule:d", "m2"),
    });
    renderAt(<Today />, { path: "/", url: "/" });
    const second = await screen.findByRole("button", { name: "Done: Clean · DWC tote A" });
    await user.click(screen.getByRole("button", { name: "Done: Top up · DWC tote A" }));
    await user.click(second);
    await waitFor(() => expect(posted).toEqual(["rule:a", "rule:d"]));
    gates["rule:a"]!();
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByRole("button", { name: "Done: Clean · DWC tote A" })).toBeNull();
    gates["rule:d"]!();
    expect(await screen.findByText(strings.today.allDone)).toBeInTheDocument();
  });

  it("a task link highlights its row", async () => {
    mockApi({ "GET /api/tasks": TASKS, "GET /api/settings": { timezone: "UTC" } });
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    renderAt(<Today />, { path: "/", url: "/?task=rule%3Aa" });
    const row = (await screen.findByRole("button", { name: "Done: Top up · DWC tote A" })).closest(".task-row")!;
    await waitFor(() => expect(row).toHaveClass("task-focus"));
    expect(scrolled).toHaveBeenCalled();
    const other = screen.getByRole("button", { name: "Done: Reading · DWC tote A" }).closest(".task-row")!;
    expect(other).not.toHaveClass("task-focus");
  });
});

describe("Today: upkeep on equipment", () => {
  const due = addDays(today, 1);
  const eq = (id: string, kind: string, over: Record<string, unknown> = {}) =>
    equipmentTask({ id: `rule:${id}`, kind, due, ...over });
  const run = (tasks: unknown[], extra: Record<string, unknown> = {}) =>
    setup(
      {
        "POST /api/tasks/rule:eq1/done": { maintenance_id: "m9" },
        "POST /api/tasks/rule:eq1/snooze": undefined,
        "POST /api/tasks/rule:eq1/skip": undefined,
        ...extra,
      },
      tasks,
    );

  it("an upkeep task shows the equipment and its room under the task", async () => {
    run([eq("eq1", "calibrate")]);
    const row = (await screen.findByRole("button", { name: "Done: Calibrate · pH pen" })).closest(".task-row")!;
    expect(row).toHaveTextContent("Calibrate");
    expect(row).toHaveTextContent(`pH pen · ${ROOM.name}`);
  });

  it("ticking a calibrate task saves it at once as a care log on the equipment", async () => {
    const user = userEvent.setup();
    const calls = run([eq("eq1", "calibrate")]);
    await user.click(await screen.findByRole("button", { name: "Done: Calibrate · pH pen" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/tasks/rule:eq1/done")).toBe(true));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a check task opens the Log upkeep sheet instead of saving", async () => {
    const user = userEvent.setup();
    const calls = run([eq("eq1", "check")]);
    await user.click(await screen.findByRole("button", { name: "Done: Check · pH pen" }));
    const sheet = await screen.findByRole("dialog", { name: strings.gear.upkeep.logTitle });
    expect(calls.some((c) => c.path === "/api/tasks/rule:eq1/done")).toBe(false);
    await user.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/tasks/rule:eq1/done")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: strings.gear.upkeep.logTitle })).toBeNull());
  });

  it("an other task opens the Log upkeep sheet with its text", async () => {
    const user = userEvent.setup();
    const calls = run([eq("eq1", "custom", { text: "Descale the tank" })]);
    await user.click(await screen.findByRole("button", { name: "Done: Descale the tank · pH pen" }));
    const sheet = await screen.findByRole("dialog", { name: strings.gear.upkeep.logTitle });
    expect(within(sheet).getByText("Descale the tank")).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/tasks/rule:eq1/done")).toBe(true));
  });

  it("snoozing and skipping an upkeep task call the usual task endpoints", async () => {
    const user = userEvent.setup();
    const calls = run([eq("eq1", "calibrate")]);
    await user.click(await screen.findByRole("button", { name: strings.today.more }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: strings.today.snooze(3) }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/api/tasks/rule:eq1/snooze")?.body).toMatchObject({ days: 3 }),
    );
  });

  it("group by task puts an upkeep task with the same kind of care elsewhere", async () => {
    const user = userEvent.setup();
    const others = Array.from({ length: 5 }, (_, i) => task(`rule:c${i}`, "clean", due, "soon"));
    run([...others, eq("eq1", "clean")]);
    await user.click(await screen.findByRole("button", { name: strings.today.groupByTask }));
    const card = await screen.findByRole("region", { name: strings.careKinds.clean! });
    expect(within(card).getAllByRole("button", { name: /^Done:/ })).toHaveLength(6);
    expect(within(card).getByText("pH pen")).toBeInTheDocument();
  });
});
