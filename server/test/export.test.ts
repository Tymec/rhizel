import { createECDH, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { createOneOffTask } from "../src/care/tasks.js";
import { photo, pushDevice, setting } from "../src/db/schema.js";
import { csvCell, EXPORT_TABLES, toCsv } from "../src/export/service.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tote, plant, tool } = careApi(() => t);
let plantId: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  const sys = await tote(await room());
  plantId = (await plant({ type: "site", id: sys.sites[0]!.id }, { name: "Habanero" })).id;
});
afterAll(() => t?.close());

describe("export", () => {
  it("json has every table", async () => {
    const res = await api("GET", "/api/export.json");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/attachment; filename="rhizel-\d{4}-\d{2}-\d{2}\.json"/);
    const body = res.json();
    expect(body).toMatchObject({ app: "rhizel", version: expect.any(String), exported_at: expect.any(String) });
    expect(Object.keys(body.tables)).toEqual(Object.keys(EXPORT_TABLES));
    expect(Object.keys(body.tables)).toEqual(expect.arrayContaining(["areas", "light_beside", "env_readings"]));
    expect(body.tables.plants[0]).toMatchObject({ id: plantId, name: "Habanero", species_id: "capsicum-annuum" });
    expect(body.tables.rooms).toHaveLength(1);
  });

  it("exports light readings, as JSON and as CSV", async () => {
    await ok(
      "POST",
      "/api/env-readings",
      { target_type: "plant", target_id: plantId, metric: "lux", value: 4200 },
      201,
    );
    const json = (await api("GET", "/api/export.json")).json();
    expect(json.tables.env_readings).toEqual([
      expect.objectContaining({ target_id: plantId, metric: "lux", value: 4200 }),
    ]);
    const csv = await api("GET", "/api/export/env_readings.csv");
    expect(csv.statusCode).toBe(200);
    expect(csv.body.split("\n")[0]).toContain("target_type");
  });

  it("json carries other names and the upkeep rows of a tool", async () => {
    const pen = await tool();
    await ok("PATCH", `/api/equipment/${pen.id}`, { aliases: ["pen", "ph meter"] });
    await ok(
      "POST",
      "/api/care/rules",
      { scope_type: "equipment", scope_id: pen.id, kind: "clean", every_days: 30 },
      201,
    );
    await ok("POST", "/api/maintenance", { scope_type: "equipment", scope_id: pen.id, kind: "calibrate" }, 201);
    await withActor(USER, () =>
      createOneOffTask(t.db, { scope_type: "equipment", scope_id: pen.id, kind: "check", due: "2026-12-30" }),
    );
    await t.db.insert(photo).values({
      ownerType: "equipment",
      ownerId: pen.id,
      takenAt: new Date(),
      file: "2026/12/pen.jpg",
      thumb: "2026/12/pen.thumb.jpg",
    });
    const { tables } = (await api("GET", "/api/export.json")).json();
    expect(tables.equipment.find((r: { id: string }) => r.id === pen.id)).toMatchObject({
      kind: "tool",
      aliases: ["pen", "ph meter"],
    });
    expect(tables.rooms[0]).toMatchObject({ aliases: [] });
    const mine = (rows: { scope_id?: string; owner_id?: string }[]) =>
      rows.filter((r) => (r.scope_id ?? r.owner_id) === pen.id);
    expect(mine(tables.care_rules)).toEqual([expect.objectContaining({ scope_type: "equipment", kind: "clean" })]);
    expect(mine(tables.maintenance)).toEqual([expect.objectContaining({ scope_type: "equipment", kind: "calibrate" })]);
    expect(mine(tables.tasks)).toEqual([expect.objectContaining({ scope_type: "equipment", kind: "check" })]);
    expect(mine(tables.photos)).toEqual([expect.objectContaining({ owner_type: "equipment" })]);
  });

  it("csv writes an other-names list as one quoted cell", async () => {
    expect(csvCell(["a", "b"])).toBe('"[""a"",""b""]"');
    expect(csvCell([])).toBe("[]");
    const [head, ...rows] = (await api("GET", "/api/export/equipment.csv")).body.replace("\uFEFF", "").split("\r\n");
    const col = head!.split(",").indexOf("aliases");
    expect(col).toBeGreaterThan(-1);
    expect(rows.join("\n")).toContain('"[""pen"",""ph meter""]"');
  });

  it("export leaves secrets out", async () => {
    t.app.config.appriseUrl = "http://apprise.example.test";
    await ok(
      "POST",
      "/api/notify/targets",
      { name: "Gotify", url: "gotifys://gotify.example.test/tok-secret", topics: ["*"], enabled: true },
      201,
    );
    await ok("PUT", "/api/notify/heartbeat", {
      enabled: true,
      url: "https://hc.example.test/ping-secret",
      every_min: 5,
    });
    await t.db.insert(pushDevice).values({
      endpoint: "https://push.example.test/sub-secret",
      p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    });
    await ok("GET", "/api/notify"); // makes the VAPID keys
    const [vapid] = await t.db.select().from(setting).where(eq(setting.key, "vapid"));
    const res = await api("GET", "/api/export.json");
    expect(res.body).not.toContain("tok-secret");
    expect(res.body).not.toContain("sub-secret");
    expect(res.body).not.toContain("ping-secret");
    expect(res.body).not.toContain((vapid!.value as { privateKey: string }).privateKey);
    expect(
      res
        .json()
        .tables.settings.map((r: { key: string }) => r.key)
        .sort(),
    ).toEqual([
      "away",
      "backup_keep",
      "backup_time",
      "camera_storage_full",
      "camera_storage_mb",
      "currency",
      "developer_mode",
      "digest_time",
      "escalate_after_days",
      "extras",
      "heat_since",
      "light_display",
      "notify_test_systems",
      "quiet_hours",
      "release_check",
      "status_light_colors",
      "status_light_quiet",
      "suggest_dry_levels",
      "tds_factor",
      "timezone",
    ]);
  });

  it("csv quotes what it must", () => {
    expect(
      toCsv(
        ["a", "b"],
        [
          { a: 'say "hi"', b: "x,y" },
          { a: null, b: "line\nbreak" },
        ],
      ),
    ).toBe('﻿a,b\r\n"say ""hi""","x,y"\r\n,"line\nbreak"\r\n');
    expect(toCsv(["t", "j", "n"], [{ t: new Date("2026-11-23T10:00:00Z"), j: { x: 1 }, n: 2.5 }])).toBe(
      '﻿t,j,n\r\n2026-11-23T10:00:00.000Z,"{""x"":1}",2.5\r\n',
    );
  });

  describe("csv formula injection", () => {
    it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"])("prefixes text starting with %j", (text) => {
      expect(csvCell(text).replace(/^"|"$/g, "")).toBe(`'${text}`);
    });

    it("leaves ordinary text, numbers and empty cells alone", () => {
      expect(csvCell("Habanero")).toBe("Habanero");
      expect(csvCell("a=b")).toBe("a=b");
      expect(csvCell("")).toBe("");
      expect(csvCell(null)).toBe("");
      expect(csvCell(-12.5)).toBe("-12.5");
      expect(csvCell(0)).toBe("0");
      expect(csvCell(true)).toBe("true");
      expect(csvCell(new Date("2026-11-23T10:00:00Z"))).toBe("2026-11-23T10:00:00.000Z");
    });

    it("prefixes before quoting", () => {
      expect(csvCell('=HYPERLINK("http://x.test","click"),1')).toBe(`"'=HYPERLINK(""http://x.test"",""click""),1"`);
      expect(csvCell("-a\nb")).toBe(`"'-a\nb"`);
    });

    it("keeps numbers numeric in a row", () => {
      expect(toCsv(["n", "s"], [{ n: -12.5, s: "-12.5" }])).toBe("\uFEFFn,s\r\n-12.5,'-12.5\r\n");
    });

    it("exports a formula-looking plant name and product name as text", async () => {
      const evil = '=HYPERLINK("http://evil.test","x")';
      try {
        await ok("PATCH", `/api/plants/${plantId}`, { name: evil });
        await ok(
          "POST",
          "/api/products",
          { name: "+cmd|' /C calc'!A0", product_role: "nutrient", unit: "l", size: 1 },
          201,
        );
        const plants = (await api("GET", "/api/export/plants.csv")).body;
        expect(plants).toContain(`"'=HYPERLINK(""http://evil.test"",""x"")"`);
        expect(plants).not.toMatch(/(^|,|\n)"?=HYPERLINK/);
        const products = (await api("GET", "/api/export/products.csv")).body;
        expect(products).toContain("'+cmd|");
      } finally {
        await ok("PATCH", `/api/plants/${plantId}`, { name: "Habanero" });
      }
    });
  });

  it("exports seed packets as a table", async () => {
    const res = await api("GET", "/api/export/seed_packets.csv");
    expect(res.statusCode).toBe(200);
    expect(res.body.split("\n")[0]).toContain("count_kind");
  });

  it("exports wishes as a table", async () => {
    await ok("POST", "/api/wishes", { species_text: "Passion fruit", form: "seeds" }, 201);
    const res = await api("GET", "/api/export/wishes.csv");
    expect(res.statusCode).toBe(200);
    const [head, row] = res.body.replace("﻿", "").split("\r\n");
    expect(head!.split(",")).toContain("species_text");
    expect(row).toContain("Passion fruit");
  });

  it("csv per table", async () => {
    const res = await api("GET", "/api/export/plants.csv");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toMatch(/filename="rhizel-plants-\d{4}-\d{2}-\d{2}\.csv"/);
    const [head, row] = res.body.replace("﻿", "").split("\r\n");
    expect(head!.split(",")).toContain("name");
    expect(row).toContain("Habanero");
    expect((await api("GET", "/api/export/areas.csv")).body.split("\n")[0]).toContain(
      "id,location_id,name,kind,sort,aliases,created_at",
    );
    expect((await api("GET", "/api/export/light_beside.csv")).body.split("\n")[0]).toContain(
      "equipment_id,target_type,target_id",
    );
    expect((await api("GET", "/api/export/nope.csv")).statusCode).toBe(404);
    expect((await api("GET", "/api/export/settings.csv")).body).not.toContain("tok-secret");
  });

  it("deleted notes stay out", async () => {
    const kept = await ok("POST", `/api/plants/${plantId}/journal`, { text: "keep me" }, 201);
    const gone = await ok("POST", `/api/plants/${plantId}/journal`, { text: "drop me" }, 201);
    await ok("DELETE", `/api/plants/${plantId}/journal/${gone.id}`, undefined, 204);
    const notes = (await ok("GET", "/api/export.json")).tables.journal.map((j: { id: string }) => j.id);
    expect(notes).toContain(kept.id);
    expect(notes).not.toContain(gone.id);
  });
});
