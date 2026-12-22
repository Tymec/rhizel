import { addDays, todayIn } from "@rhizel/shared";
import { and, eq, ne } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { createOneOffTask, listTasks } from "../src/care/tasks.js";
import { careRule } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const {
  api,
  ok,
  room,
  plant,
  growing: { tote, vessel },
  ...bare
} = careApi(() => t);
let roomId: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  roomId = await room();
});
afterAll(() => t?.close());

type Task = {
  id: string;
  kind: string;
  scope: { type: string; id: string; name: string; room: string };
  due: string;
  state: string;
  late_days: number;
  hint: string | null;
  litres: number | null;
  source: string;
  plant_id?: string | null;
};
const today = () => todayIn("UTC");
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
const tasks = async (days = 2) => (await ok("GET", `/api/tasks?days=${days}`)) as Task[];
const forScope = async (id: string, days = 2) => (await tasks(days)).filter((x) => x.scope.id === id);
/** Make one rule of a scope due `n` days ago (others stay in the future). */
const makeDue = (scopeId: string, kind: string, lateDays: number, every = 3) =>
  t.db
    .update(careRule)
    .set({ everyDays: every, anchorAt: daysAgo(every + lateDays) })
    .where(and(eq(careRule.scopeId, scopeId), eq(careRule.kind, kind)));

describe("tasks", () => {
  it("a pot with a tray check gives one task for the look, not a second plain Check", async () => {
    const sys = await tote(roomId, { type: "kratky", name: "Basil jar", layout: { type: "single" } });
    await makeDue(sys.id, "check", 1, 7);
    await makeDue(sys.id, "check_trays", 0, 2);
    const kinds = (await forScope(sys.id, 0)).map((x) => x.kind);
    expect(kinds).toContain("check_trays");
    expect(kinds).not.toContain("check");
  });

  it("the plain Check comes back once the tray check isn't due: it is never lost", async () => {
    const sys = await tote(roomId, { type: "kratky", name: "Mint jar", layout: { type: "single" } });
    await makeDue(sys.id, "check", 1, 7);
    // The tray check was just done: next due in two days, after the Check's day.
    await t.db
      .update(careRule)
      .set({ everyDays: 2, anchorAt: new Date() })
      .where(and(eq(careRule.scopeId, sys.id), eq(careRule.kind, "check_trays")));
    const kinds = (await forScope(sys.id, 0)).map((x) => x.kind);
    expect(kinds).toContain("check");
    expect(kinds).not.toContain("check_trays");
  });

  it("a task of a pot with one plant carries the plant's name and the pot type", async () => {
    const sys = await tote(roomId, { name: "Aloe vera pot", layout: { type: "single" } });
    await makeDue(sys.id, "top_up", 1);
    const [one] = await forScope(sys.id, 0);
    expect(one).toMatchObject({ plant: "Filler", system_type: "dwc", scope: { name: "Aloe vera pot" } });
    expect(await ok("GET", `/api/plants/${one!.plant_id}`)).toMatchObject({ name: "Filler" });
  });

  it("today lists due and overdue, coming up the next two days", async () => {
    const sys = await tote(roomId, { name: "Tote T1" });
    await makeDue(sys.id, "top_up", 2);
    await makeDue(sys.id, "reading", 0);
    await t.db
      .update(careRule)
      .set({ everyDays: 3, anchorAt: daysAgo(1) })
      .where(and(eq(careRule.scopeId, sys.id), eq(careRule.kind, "reservoir_change")));
    const now = await forScope(sys.id, 0);
    expect(now.map((x) => [x.kind, x.state, x.late_days])).toEqual([
      ["top_up", "overdue", 2],
      ["reading", "overdue", 0],
    ]);
    expect(now[0]).toMatchObject({
      id: expect.stringMatching(/^rule:/),
      source: "rule",
      scope: { type: "system", name: "Tote T1" },
    });
    const soon = await forScope(sys.id, 2);
    expect(soon.map((x) => x.kind)).toEqual(["top_up", "reading", "reservoir_change", "check_trays"]);
  });

  it("due today follows the settings timezone", async () => {
    const sys = await tote(roomId);
    await t.db
      .update(careRule)
      .set({ everyDays: 2, anchorAt: new Date("2026-11-21T00:00:00Z") })
      .where(and(eq(careRule.scopeId, sys.id), eq(careRule.kind, "reading")));
    const now = new Date("2026-11-22T11:00:00Z");
    await ok("PATCH", "/api/settings", { timezone: "UTC" });
    expect((await listTasks(t.db, t.app.config, { days: 0, now })).some((x) => x.scope.id === sys.id)).toBe(false);
    await ok("PATCH", "/api/settings", { timezone: "Pacific/Kiritimati" });
    const list = await listTasks(t.db, t.app.config, { days: 0, now });
    expect(list.find((x) => x.scope.id === sys.id)).toMatchObject({
      kind: "reading",
      due: "2026-11-23",
      state: "overdue",
    });
    await ok("PATCH", "/api/settings", { timezone: "UTC" });
  });

  it("done logs the kind and moves the due date", async () => {
    const sys = await tote(roomId);
    await makeDue(sys.id, "top_up", 1);
    const [task] = await forScope(sys.id, 0);
    const res = await ok("POST", `/api/tasks/${task!.id}/done`, { data: { litres: 3.5 } }, 201);
    expect(res.maintenance_id).toBeTruthy();
    expect(await forScope(sys.id, 0)).toEqual([]);
    const log = await ok("GET", `/api/maintenance?scope_type=system&scope_id=${sys.id}&kind=top_up`);
    expect(log[0].data).toEqual({ litres: 3.5 });
  });

  it("a reading task is done with values", async () => {
    const sys = await tote(roomId);
    await makeDue(sys.id, "reading", 0);
    const [task] = await forScope(sys.id, 0);
    const res = await ok("POST", `/api/tasks/${task!.id}/done`, { reading: { ph: 6.0, ec: 2.0 } }, 201);
    expect(res.reading_entry_id).toBeTruthy();
    expect(await forScope(sys.id, 0)).toEqual([]);
  });

  it("undo of done brings the task back", async () => {
    const sys = await tote(roomId);
    await makeDue(sys.id, "top_up", 1);
    const [task] = await forScope(sys.id, 0);
    const res = await ok("POST", `/api/tasks/${task!.id}/done`, {}, 201);
    await ok("DELETE", `/api/maintenance/${res.maintenance_id}`, undefined, 204);
    expect((await forScope(sys.id, 0)).map((x) => x.id)).toEqual([task!.id]);
  });

  it("snooze hides it until then", async () => {
    const sys = await tote(roomId);
    await makeDue(sys.id, "top_up", 1);
    const [task] = await forScope(sys.id, 0);
    await ok("POST", `/api/tasks/${task!.id}/snooze`, { days: 3 }, 204);
    expect(await forScope(sys.id, 2)).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ kind: "top_up" })]),
    );
    expect((await forScope(sys.id, 3)).find((x) => x.kind === "top_up")?.due).toBe(addDays(today(), 3));
  });

  it("skip restarts the interval", async () => {
    const sys = await tote(roomId);
    await makeDue(sys.id, "top_up", 1);
    const [task] = await forScope(sys.id, 0);
    await ok("POST", `/api/tasks/${task!.id}/skip`, undefined, 204);
    expect((await forScope(sys.id, 3)).find((x) => x.kind === "top_up")?.due).toBe(addDays(today(), 3));
  });

  it("one adjust task per scope and metric", async () => {
    const sys = await tote(roomId);
    await plant({ type: "site", id: sys.sites[0]!.id }); // pepper, fruiting: pH 5.8–6.3
    for (let i = 0; i < 3; i++)
      await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.8 }, 201);
    let adjust = (await forScope(sys.id, 0)).filter((x) => x.kind === "ph_adjust");
    expect(adjust).toHaveLength(1);
    expect(adjust[0]).toMatchObject({ source: "reading", hint: "pH 6.8 · target 5.8–6.3" });
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.0 }, 201);
    adjust = (await forScope(sys.id, 0)).filter((x) => x.kind === "ph_adjust");
    expect(adjust).toEqual([]);
  });

  it("an empty system or vessel waits until something grows there, then counts from that day; the tray check stays", async () => {
    const sys = await bare.tote(roomId);
    await makeDue(sys.id, "top_up", 1);
    expect((await forScope(sys.id, 2)).map((x) => x.kind)).toEqual(["check_trays"]);
    const status = (await ok("GET", `/api/care/status?scope_type=system&scope_id=${sys.id}`)) as {
      kinds: { kind: string; paused: unknown }[];
    }[];
    expect(status[0]!.kinds.find((k) => k.kind === "top_up")!.paused).toEqual({ reason: "empty", until: null });
    const pl = await plant({ type: "site", id: sys.sites[0]!.id });
    expect((await forScope(sys.id, 0)).map((x) => x.kind)).toEqual(["top_up"]);
    await ok("POST", `/api/plants/${pl.id}/end`, { status: "lost", at: daysAgo(1).toISOString() });
    expect((await forScope(sys.id, 0)).map((x) => x.kind)).toEqual([]);
    // A plant placed today in the emptied tote: its care counts from today, not from the last top-up.
    await plant({ type: "site", id: sys.sites[1]!.id }, { name: "New", acquired_at: today() });
    expect((await forScope(sys.id, 0)).map((x) => x.kind)).toEqual([]);
    expect((await forScope(sys.id, 3)).find((x) => x.kind === "top_up")?.due).toBe(addDays(today(), 3));

    const v = await bare.vessel(roomId);
    await makeDue(v.id, "mist", 1, 1);
    expect(await forScope(v.id, 0)).toEqual([]);
    const packet = await ok(
      "POST",
      "/api/packets",
      { species_id: "capsicum-annuum", count_kind: "exact", count: 10 },
      201,
    );
    await ok("POST", "/api/seed-batches", { vessel_id: v.id, packet_id: packet.id, sown_count: 4 }, 201);
    // Sown today: misting counts from today, so it isn't late at once.
    expect(await forScope(v.id, 0)).toEqual([]);
    expect((await forScope(v.id, 1)).map((x) => [x.kind, x.due])).toEqual([["mist", addDays(today(), 1)]]);
    const sown = (await ok("GET", `/api/care/status?scope_type=vessel&scope_id=${v.id}`)) as {
      kinds: { kind: string; paused: unknown }[];
    }[];
    expect(sown[0]!.kinds.find((k) => k.kind === "mist")!.paused).toBeNull();
  });

  it("a move inside the same system doesn't restart its care", async () => {
    const sys = await bare.tote(roomId);
    const pl = await plant({ type: "site", id: sys.sites[0]!.id });
    await makeDue(sys.id, "top_up", 1);
    await ok("POST", `/api/plants/${pl.id}/move`, { target: { type: "site", id: sys.sites[2]!.id } });
    expect((await forScope(sys.id, 0)).map((x) => [x.kind, x.late_days])).toEqual([["top_up", 1]]);
  });

  it("a seedling graduating into an emptied system restarts its care today, not from its sowing day", async () => {
    const sys = await bare.tote(roomId);
    const old = await plant({ type: "site", id: sys.sites[0]!.id });
    await ok("POST", `/api/plants/${old.id}/end`, { status: "lost", at: daysAgo(10).toISOString() });
    await makeDue(sys.id, "top_up", 1);
    const tray = await bare.vessel(roomId);
    const packet = await ok(
      "POST",
      "/api/packets",
      { species_id: "capsicum-annuum", count_kind: "exact", count: 10 },
      201,
    );
    const b = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: tray.id, packet_id: packet.id, sown_count: 4, sown_at: addDays(today(), -30) },
      201,
    );
    await ok("POST", `/api/seed-batches/${b.id}/counts`, { at: daysAgo(5).toISOString(), sprouted: 2, alive: 2 });
    await ok("POST", `/api/seed-batches/${b.id}/graduate`, {
      plants: [{ name: "Grad", target: { type: "site", id: sys.sites[1]!.id } }],
    });
    expect(await forScope(sys.id, 0)).toEqual([]);
    expect((await forScope(sys.id, 3)).find((x) => x.kind === "top_up")?.due).toBe(addDays(today(), 3));
  });

  it("a move into another, empty pot restarts that pot's care; one done since then still counts from then", async () => {
    const a = await bare.vessel(roomId);
    const b = await bare.vessel(roomId);
    const pl = await plant({ type: "vessel", id: a.id });
    await makeDue(b.id, "mist", 1, 1);
    await ok("POST", `/api/plants/${pl.id}/move`, { target: { type: "vessel", id: b.id } });
    expect(await forScope(b.id, 0)).toEqual([]);
    expect((await forScope(b.id, 1)).map((x) => [x.kind, x.due])).toEqual([["mist", addDays(today(), 1)]]);
    // Pot A was occupied since the plant's acquisition, long ago: done yesterday, so due from yesterday, not then.
    const c = await bare.vessel(roomId);
    await plant({ type: "vessel", id: c.id }, { name: "Long", acquired_at: addDays(today(), -10) });
    await t.db
      .update(careRule)
      .set({ everyDays: 3, anchorAt: daysAgo(1) })
      .where(and(eq(careRule.scopeId, c.id), eq(careRule.kind, "mist")));
    expect((await forScope(c.id, 3)).map((x) => [x.kind, x.due])).toEqual([["mist", addDays(today(), 2)]]);
  });

  it("retired and archived scopes have no tasks", async () => {
    const sys = await bare.tote(roomId);
    await makeDue(sys.id, "top_up", 1);
    await ok("POST", `/api/systems/${sys.id}/retire`);
    expect(await forScope(sys.id, 0)).toEqual([]);
    const v = await vessel(roomId);
    await makeDue(v.id, "mist", 1, 1);
    expect((await forScope(v.id, 0)).length).toBe(1);
    // Archiving needs it empty: its only plant goes first.
    await ok("POST", `/api/plants/${v.filler}/end`, { status: "lost" });
    await ok("PATCH", `/api/vessels/${v.id}`, { status: "archived" });
    expect(await forScope(v.id, 0)).toEqual([]);
  });

  it("top-up hint uses the last litres", async () => {
    const sys = await tote(roomId);
    expect((await forScope(sys.id, 3)).find((x) => x.kind === "top_up")).toMatchObject({
      hint: "about 2 L",
      litres: 2,
    });
    await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "system", scope_id: sys.id, kind: "top_up", data: { litres: 3.5 }, at: daysAgo(4).toISOString() },
      201,
    );
    await makeDue(sys.id, "top_up", 1);
    expect((await forScope(sys.id, 0)).find((x) => x.kind === "top_up")).toMatchObject({
      hint: "about 3.5 L",
      litres: 3.5,
    });
  });

  it("summary marks plants by their system", async () => {
    const sys = await tote(roomId);
    const pl = await plant({ type: "site", id: sys.sites[1]!.id }, { name: "Habanero" });
    await makeDue(sys.id, "top_up", 1);
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.1, ec: 2.0 }, 201);
    const sum = await ok("GET", "/api/care/summary");
    expect(sum[`system:${sys.id}`]).toMatchObject({
      worst: { kind: "top_up", state: "overdue" },
      due_count: 1,
      reading: { ph: 6.1, ec: 2 },
    });
    expect(sum[`plant:${pl.id}`].worst).toMatchObject({ kind: "top_up", state: "overdue" });
  });

  it("system targets are the overlap of its plants", async () => {
    const sys = await tote(roomId);
    await plant({ type: "site", id: sys.sites[0]!.id }); // pepper fruiting
    const list: { metric: string; plants: unknown }[] = await ok("GET", `/api/systems/${sys.id}/targets`);
    expect(Object.fromEntries(list.map((x) => [x.metric, x.plants]))).toEqual({
      ph: [5.8, 6.3],
      ec: [1.8, 2.5],
      water_c: [18, 23],
      air_c: null,
      humidity_pct: null,
    });
  });

  it("a snoozed adjust task stays the only one and still closes", async () => {
    const sys = await tote(roomId);
    await plant({ type: "site", id: sys.sites[0]!.id });
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.8 }, 201);
    const [adj] = (await forScope(sys.id, 0)).filter((x) => x.kind === "ph_adjust");
    await ok("POST", `/api/tasks/${adj!.id}/snooze`, { days: 1 }, 204);
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.9 }, 201);
    expect((await forScope(sys.id, 5)).filter((x) => x.kind === "ph_adjust")).toHaveLength(1);
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.0 }, 201);
    expect((await forScope(sys.id, 5)).filter((x) => x.kind === "ph_adjust")).toEqual([]);
  });

  it("the task says the reading rounded, the stored value stays", async () => {
    const sys = await tote(roomId);
    await plant({ type: "site", id: sys.sites[0]!.id });
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.81234 }, 201);
    const [adj] = (await forScope(sys.id, 0)).filter((x) => x.kind === "ph_adjust");
    expect(adj!.hint).toMatch(/^pH 6\.81 · target /);
    const latest = await ok("GET", `/api/readings/latest?scope_type=system&scope_id=${sys.id}`);
    expect(latest.ph.value).toBe(6.81234);
  });

  it("a reading just past the target isn't rounded onto it in the task", async () => {
    const sys = await tote(roomId);
    await plant({ type: "site", id: sys.sites[0]!.id });
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.81234 }, 201);
    const [first] = (await forScope(sys.id, 0)).filter((x) => x.kind === "ph_adjust");
    const max = Number(/target [\d.]+–([\d.]+)/.exec(first!.hint ?? "")![1]);
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: max + 0.0004 }, 201);
    const [adj] = (await forScope(sys.id, 0)).filter((x) => x.kind === "ph_adjust");
    expect(adj!.hint).toBe(`pH ${max + 0.0004} · target ${first!.hint!.split("target ")[1]}`);
  });

  it("undo of a reading takes back what it did to adjust tasks", async () => {
    const sys = await tote(roomId);
    await plant({ type: "site", id: sys.sites[0]!.id });
    const bad = await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.8 }, 201);
    expect((await forScope(sys.id, 0)).some((x) => x.kind === "ph_adjust")).toBe(true);
    await ok("DELETE", `/api/readings/${bad.entry_id}`, undefined, 204);
    expect((await forScope(sys.id, 0)).some((x) => x.kind === "ph_adjust")).toBe(false);
    await ok(
      "POST",
      "/api/readings",
      { scope_type: "system", scope_id: sys.id, ph: 6.8, at: daysAgo(1).toISOString() },
      201,
    );
    const good = await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.0 }, 201);
    expect((await forScope(sys.id, 0)).some((x) => x.kind === "ph_adjust")).toBe(false);
    await ok("DELETE", `/api/readings/${good.entry_id}`, undefined, 204);
    expect((await forScope(sys.id, 0)).some((x) => x.kind === "ph_adjust")).toBe(true);
  });

  it("logging from a tile clears a snooze", async () => {
    const v = await vessel(roomId);
    await makeDue(v.id, "mist", 0, 1);
    const [task] = await forScope(v.id, 0);
    await ok("POST", `/api/tasks/${task!.id}/snooze`, { days: 3 }, 204);
    await ok("POST", "/api/maintenance", { scope_type: "vessel", scope_id: v.id, kind: "mist" }, 201);
    expect((await forScope(v.id, 1)).find((x) => x.kind === "mist")?.due).toBe(addDays(today(), 1));
  });

  it("malformed task ids are not found", async () => {
    for (const id of [
      "------------------------------------",
      "rule:------------------------------------",
      "rule:nope",
      "x",
    ])
      expect((await api("POST", `/api/tasks/${id}/skip`)).statusCode).toBe(404);
  });

  it("a finished one-off task can't be done again", async () => {
    const sys = await tote(roomId);
    await plant({ type: "site", id: sys.sites[0]!.id });
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.8 }, 201);
    const [adj] = (await forScope(sys.id, 0)).filter((x) => x.kind === "ph_adjust");
    await ok("POST", `/api/tasks/${adj!.id}/done`, {}, 201);
    for (const a of ["done", "skip"])
      expect((await api("POST", `/api/tasks/${adj!.id}/${a}`, {})).statusCode).toBe(409);
    expect((await api("POST", `/api/tasks/${adj!.id}/snooze`, { days: 1 })).statusCode).toBe(409);
    const log = await ok("GET", `/api/maintenance?scope_type=system&scope_id=${sys.id}&kind=ph_adjust`);
    expect(log).toHaveLength(1);
  });

  it("undo of a done adjust task keeps one open when a newer reading opened another", async () => {
    const sys = await tote(roomId);
    await plant({ type: "site", id: sys.sites[0]!.id });
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.8 }, 201);
    const [adj] = (await forScope(sys.id, 0)).filter((x) => x.kind === "ph_adjust");
    const done = await ok("POST", `/api/tasks/${adj!.id}/done`, {}, 201);
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 7.0 }, 201);
    await ok("DELETE", `/api/maintenance/${done.maintenance_id}`, undefined, 204);
    const open = (await forScope(sys.id, 0)).filter((x) => x.kind === "ph_adjust");
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ hint: "pH 7 · target 5.8–6.3" });
  });

  it("summary names custom reminders by their text", async () => {
    const v = await vessel(roomId);
    const rule = await ok(
      "POST",
      "/api/care/rules",
      { scope_type: "vessel", scope_id: v.id, kind: "custom", every_days: 1, text: "Open the vents" },
      201,
    );
    await t.db
      .update(careRule)
      .set({ anchorAt: daysAgo(3) })
      .where(eq(careRule.id, rule.id));
    await t.db
      .update(careRule)
      .set({ everyDays: 30 })
      .where(and(eq(careRule.scopeId, v.id), ne(careRule.kind, "custom")));
    const sum = await ok("GET", "/api/care/summary");
    expect(sum[`vessel:${v.id}`].worst).toMatchObject({ kind: "custom", text: "Open the vents", state: "overdue" });
  });

  it("keeps a custom reminder's own words with its done, snoozed and skipped entries", async () => {
    const v = await vessel(roomId);
    const open = async (text: string) => {
      const r = await withActor(USER, () =>
        createOneOffTask(t.db, {
          scope_type: "vessel",
          scope_id: v.id,
          kind: "custom",
          due: today(),
          text,
        }),
      );
      return r.id;
    };
    const done = await open("Wipe the lid");
    const snoozed = await open("Check for algae");
    const skipped = await open("Rinse the jar");
    await ok("POST", `/api/tasks/${done}/done`, {}, 201);
    await ok("POST", `/api/tasks/${snoozed}/snooze`, { days: 2 }, 204);
    await ok("POST", `/api/tasks/${skipped}/skip`, {}, 204);
    const page = await ok("GET", `/api/activity?target_type=vessel&target_id=${v.id}&limit=50`);
    const text = (action: string) =>
      page.entries.find((e: { action: string }) => e.action === action)?.data.text as string | undefined;
    expect(text("task.done")).toBe("Wipe the lid");
    expect(text("task.snooze")).toBe("Check for algae");
    expect(text("task.skip")).toBe("Rinse the jar");
  });
});
