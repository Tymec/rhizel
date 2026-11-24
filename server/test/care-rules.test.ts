import { addDays } from "@hydrocore/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { backfillTemplateRules } from "../src/care/rules.js";
import { careRule } from "../src/db/schema.js";
import { todayIn } from "../src/plants/service.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tote, pot, plant, vessel } = careApi(() => t);
let roomId: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  roomId = await room();
});
afterAll(() => t?.close());

const today = () => todayIn("UTC");
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
type Group = {
  scope: { type: string; id: string };
  kinds: {
    kind: string;
    rule_id: string | null;
    every_days: number | null;
    learned: boolean;
    last_done: string | null;
    due: string | null;
    state: string;
  }[];
};
const status = async (type: string, id: string) =>
  (await ok("GET", `/api/care/status?scope_type=${type}&scope_id=${id}`)) as Group[];
const kind = (g: Group, k: string) => g.kinds.find((x) => x.kind === k)!;
/** Pretend the rules were made a month ago, so the log decides the dates. */
const ageRules = (scopeId: string) =>
  t.db
    .update(careRule)
    .set({ anchorAt: new Date(Date.now() - 30 * 86_400_000) })
    .where(eq(careRule.scopeId, scopeId));

describe("care rules", () => {
  it("a new dwc gets its template rules", async () => {
    const sys = await tote(roomId);
    const [g] = await status("system", sys.id);
    expect(g!.kinds.map((k) => [k.kind, k.every_days])).toEqual([
      ["top_up", 3],
      ["reservoir_change", 14],
      ["reading", 3],
      ["clean", null],
      ["calibrate", 21],
      ["check_trays", 2],
    ]);
  });

  it("new rules start their clock now", async () => {
    const sys = await tote(roomId);
    let [g] = await status("system", sys.id);
    expect(g!.kinds.some((k) => k.state === "overdue")).toBe(false);
    expect(kind(g!, "reading").due).toBe(addDays(today(), 3));
    await t.db.delete(careRule).where(eq(careRule.scopeId, sys.id));
    await backfillTemplateRules(t.db);
    [g] = await status("system", sys.id);
    expect(kind(g!, "reading").due).toBe(addDays(today(), 3));
    expect(g!.kinds.some((k) => k.state === "overdue")).toBe(false);
  });

  it("logging resets the clock", async () => {
    const sys = await tote(roomId);
    await ageRules(sys.id);
    await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "system", scope_id: sys.id, kind: "top_up", data: { litres: 2 } },
      201,
    );
    const [g] = await status("system", sys.id);
    expect(kind(g!, "top_up")).toMatchObject({ last_done: today(), due: addDays(today(), 3), state: "ok" });
  });

  it("deleting the last entry moves last done back", async () => {
    const sys = await tote(roomId);
    await ageRules(sys.id);
    await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "system", scope_id: sys.id, kind: "top_up", at: daysAgo(5) },
      201,
    );
    const newer = await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "system", scope_id: sys.id, kind: "top_up", at: daysAgo(1) },
      201,
    );
    await ok("DELETE", `/api/maintenance/${newer.id}`, undefined, 204);
    const [g] = await status("system", sys.id);
    expect(kind(g!, "top_up")).toMatchObject({ last_done: daysAgo(5).slice(0, 10), state: "overdue" });
  });

  it("no reminder shows only last done", async () => {
    const sys = await tote(roomId);
    const rule = kind((await status("system", sys.id))[0]!, "calibrate");
    await ok("PATCH", `/api/care/rules/${rule.rule_id}`, { every_days: null });
    const after = kind((await status("system", sys.id))[0]!, "calibrate");
    expect(after).toMatchObject({ every_days: null, due: null, state: "none" });
  });

  it("soil water interval is learned", async () => {
    const p = await pot(roomId);
    await ageRules(p.id);
    for (const d of [15, 10, 6, 0])
      await ok(
        "POST",
        "/api/maintenance",
        { scope_type: "system", scope_id: p.id, kind: "water", at: daysAgo(d) },
        201,
      );
    const water = kind((await status("system", p.id))[0]!, "water");
    expect(water).toMatchObject({ every_days: 5, learned: true, due: addDays(today(), 5) });
  });

  it("a plant shows its system's care", async () => {
    const sys = await tote(roomId);
    const pl = await plant({ type: "site", id: sys.sites[0]!.id });
    const groups = await status("plant", pl.id);
    expect(groups.map((g) => g.scope)).toEqual([
      { type: "plant", id: pl.id, name: "Pepper" },
      { type: "system", id: sys.id, name: "Tote" },
    ]);
    expect(kind(groups[1]!, "top_up").every_days).toBe(3);
  });

  it("vessels get their template rules", async () => {
    const v = await vessel(roomId);
    const [g] = await status("vessel", v.id);
    expect(g!.kinds.map((k) => [k.kind, k.every_days])).toEqual([
      ["check", 7],
      ["mist", 1],
    ]);
  });

  it("template rules can't be deleted, user rules can", async () => {
    const sys = await tote(roomId);
    const rule = kind((await status("system", sys.id))[0]!, "clean");
    expect((await api("DELETE", `/api/care/rules/${rule.rule_id}`)).statusCode).toBe(409);
    const custom = await ok(
      "POST",
      "/api/care/rules",
      { scope_type: "system", scope_id: sys.id, kind: "custom", every_days: 21, text: "Wipe the lid" },
      201,
    );
    await ok("DELETE", `/api/care/rules/${custom.id}`, undefined, 204);
    const left = await t.db
      .select()
      .from(careRule)
      .where(and(eq(careRule.scopeId, sys.id), eq(careRule.kind, "custom")));
    expect(left).toEqual([]);
  });

  it("no reminder on a learned rule stays off", async () => {
    const p = await pot(roomId);
    await ageRules(p.id);
    for (const d of [15, 10, 6, 0])
      await ok(
        "POST",
        "/api/maintenance",
        { scope_type: "system", scope_id: p.id, kind: "water", at: daysAgo(d) },
        201,
      );
    const water = kind((await status("system", p.id))[0]!, "water");
    await ok("PATCH", `/api/care/rules/${water.rule_id}`, { every_days: null });
    expect(kind((await status("system", p.id))[0]!, "water")).toMatchObject({
      every_days: null,
      due: null,
      state: "none",
    });
  });

  it("a plant can't get its own reminder for reservoir care", async () => {
    const sys = await tote(roomId);
    const pl = await plant({ type: "site", id: sys.sites[0]!.id });
    for (const k of ["top_up", "reading"])
      expect(
        (await api("POST", "/api/care/rules", { scope_type: "plant", scope_id: pl.id, kind: k, every_days: 3 }))
          .statusCode,
      ).toBe(400);
    await ok("POST", "/api/care/rules", { scope_type: "plant", scope_id: pl.id, kind: "prune", every_days: 14 }, 201);
  });
});
