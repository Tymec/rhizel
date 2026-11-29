import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import exifReader from "exif-reader";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, photo } from "../src/db/schema.js";
import { createPhotoTickets } from "../src/mcp/photoTickets.js";
import { shellQuote } from "../src/mcp/tools/photos.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

const sh = promisify(execFile);

let t: TestApp;
let c: Client;
let key: { id: string; name: string; token: string };
let dir: string;
let origin: string;
const { ok, room, pot } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  key = await makeKey(t, "Claude Code");
  c = await mcpClient(t, key.token);
  const addr = t.app.server.address();
  if (!addr || typeof addr === "string") throw new Error("not listening");
  origin = `http://127.0.0.1:${addr.port}`;
  dir = await mkdtemp(join(tmpdir(), "rhizel-mcp-photos-"));
});
afterAll(async () => {
  await c?.close();
  await t?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const call = async (client: Client, args: Record<string, unknown>) => {
  const res = await client.callTool({ name: "add_photo", arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  return res.isError ? { isError: true as const, text } : { isError: false as const, text, json: JSON.parse(text) };
};
const link = async (args: Record<string, unknown>, client = c) => {
  const r = await call(client, args);
  if (r.isError) throw new Error(r.text);
  return r.json as { upload_url: string; command: string; expires_at: string; owner: { type: string; id: string } };
};
/** The tool's command, pointed at the test server instead of PUBLIC_BASE_URL. */
const local = (s: string) => s.replace("https://hydro.example.test", origin);
async function runCommand(command: string) {
  try {
    const { stdout } = await sh("sh", ["-c", local(command)]);
    return { code: 0, out: stdout };
  } catch (err) {
    const e = err as { code: number; stdout: string };
    return { code: e.code, out: e.stdout };
  }
}

const gpsJpeg = () =>
  sharp({ create: { width: 640, height: 480, channels: 3, background: "#4a7" } })
    .jpeg()
    .withExif({
      IFD0: { Make: "TestPhone" },
      IFD2: { DateTimeOriginal: "2026:06:01 10:20:30", OffsetTimeOriginal: "+02:00" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "50/1 3/1 41/1", GPSLongitudeRef: "E", GPSLongitude: "19/1 56/1 18/1" },
    })
    .toBuffer();
async function photoFile(name: string, data?: Buffer) {
  const path = join(dir, name);
  await writeFile(path, data ?? (await gpsJpeg()));
  return path;
}
const newPlant = async () =>
  (await ok("POST", "/api/plants", { name: "Basil", species_id: "capsicum-annuum", origin: "bought" }, 201))
    .id as string;

describe("add_photo", () => {
  it("is listed, and photos can't be changed or deleted through the assistant", async () => {
    const names = (await c.listTools()).tools.map((x) => x.name);
    expect(names.filter((n) => /photo/.test(n))).toEqual(["add_photo"]);
  });

  it("gives a one-time link; curl stores the full photo without GPS or EXIF, as the assistant", async () => {
    const plantId = await newPlant();
    // A name with a quote, a semicolon and spaces: the command quotes it for the shell and for curl.
    const path = await photoFile("Grower's basil; day 3.jpg");
    const l = await link({ path, plant_id: plantId, caption: "Day 3" });
    expect(l.upload_url).toMatch(/^https:\/\/hydro\.example\.test\/mcp\/photos\/[\w-]{43}$/);
    expect(l.owner).toEqual({ type: "plant", id: plantId });
    expect(new Date(l.expires_at).getTime() - Date.now()).toBeGreaterThan(9 * 60_000);
    expect(l.command).toContain(path.replaceAll("'", `'\\''`));

    const before = new Set((await t.db.select({ id: activity.id }).from(activity)).map((r) => r.id));
    const r = await runCommand(l.command);
    expect(r.code, r.out).toBe(0);
    const p = JSON.parse(r.out);
    expect(p).toMatchObject({ owner_type: "plant", owner_id: plantId, caption: "Day 3", width: 640, height: 480 });
    expect(p.taken_at).toBe("2026-06-01T08:20:30.000Z");

    const [row] = (await t.db.select().from(photo)).filter((x) => x.id === p.id);
    const stored = await readFile(join(t.photoDir, row!.file));
    const meta = await sharp(stored).metadata();
    expect(meta.exif).toBeUndefined();
    expect(stored.includes(Buffer.from("TestPhone"))).toBe(false);
    // The original really had GPS.
    expect(exifReader((await sharp(await readFile(path)).metadata()).exif!).GPSInfo).toBeDefined();

    const rows = (await t.db.select().from(activity)).filter((x) => !before.has(x.id));
    expect(rows.map((x) => [x.action, x.actorType, x.actorId, x.actorLabel])).toEqual([
      ["photo.add", "assistant", key.id, "Claude Code"],
    ]);

    // One photo per link.
    const again = await runCommand(l.command);
    expect(again.code).not.toBe(0);
    expect(again.out).toContain("isn't valid any more");
  });

  it("attaches to a seed batch and a system", async () => {
    const loc = await room();
    const vessel = await ok(
      "POST",
      "/api/vessels",
      { location_id: loc, name: "Tray", kind: "cube_tray", medium: "rockwool" },
      201,
    );
    const packet = await ok(
      "POST",
      "/api/packets",
      { species_id: "capsicum-annuum", count_kind: "exact", count: 10 },
      201,
    );
    const batch = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: vessel.id, packet_id: packet.id, sown_count: 4 },
      201,
    );
    const system = await pot(loc);
    const path = await photoFile("tray.jpg");
    for (const [arg, id, type] of [
      ["batch_id", batch.id, "batch"],
      ["system_id", system.id, "system"],
    ] as const) {
      const r = await runCommand((await link({ path, [arg]: id })).command);
      expect(r.code, r.out).toBe(0);
      expect(JSON.parse(r.out)).toMatchObject({ owner_type: type, owner_id: id });
    }
  });

  it("a refused file keeps the link working for the right one", async () => {
    const plantId = await newPlant();
    const bad = await photoFile("notes.jpg", Buffer.from("not a photo"));
    const l = await link({ path: bad, plant_id: plantId });
    const r = await runCommand(l.command);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("That file isn't a photo we can read");
    const good = await photoFile("good.jpg");
    const r2 = await runCommand(l.command.replace(bad, good));
    expect(r2.code, r2.out).toBe(0);
  });

  it("refuses without exactly one owner, a relative path or an unknown owner", async () => {
    const plantId = await newPlant();
    const system = await pot(await room());
    expect((await call(c, { path: "/tmp/a.jpg" })).text).toBe("Give exactly one of plant_id, batch_id or system_id");
    expect((await call(c, { path: "/tmp/a.jpg", plant_id: plantId, system_id: system.id })).isError).toBe(true);
    expect((await call(c, { path: "~/a.jpg", plant_id: plantId })).text).toMatch(/full path/);
    expect((await call(c, { path: "/tmp/a.jpg", plant_id: crypto.randomUUID() })).text).toBe("No such plant");
  });

  it("an unknown token and a revoked key's link are 404", async () => {
    const unknown = await t.app.inject({ method: "POST", url: "/mcp/photos/nope" });
    expect(unknown.statusCode).toBe(404);

    const k2 = await makeKey(t, "Other");
    const c2 = await mcpClient(t, k2.token);
    const l = await link({ path: await photoFile("r.jpg"), plant_id: await newPlant() }, c2);
    await ok("POST", `/api/keys/${k2.id}/revoke`);
    const r = await runCommand(l.command);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("isn't valid any more");
    await c2.close().catch(() => {});
  });

  it("refuses a foreign Origin", async () => {
    const l = await link({ path: "/tmp/x.jpg", plant_id: await newPlant() });
    const res = await t.app.inject({
      method: "POST",
      url: new URL(l.upload_url).pathname,
      headers: { origin: "https://evil.example" },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe("photo tickets", () => {
  const ticket = { keyId: "k", keyName: "K", owner_type: "plant" as const, owner_id: "p" };

  it("expire, are taken by one upload at a time and cap the count", () => {
    let now = 0;
    const s = createPhotoTickets({ ttlMs: 1000, max: 2, now: () => now });
    const a = s.issue(ticket).token;
    expect(s.take(a)).toMatchObject(ticket);
    expect(s.take(a)).toBeUndefined(); // busy
    s.giveBack(a);
    expect(s.take(a)).toBeDefined();
    s.finish(a);
    expect(s.take(a)).toBeUndefined();

    const b = s.issue(ticket).token;
    now = 1000;
    expect(s.take(b)).toBeUndefined();

    const x = s.issue(ticket).token;
    s.issue(ticket);
    s.issue(ticket);
    expect(s.take(x)).toBeUndefined(); // the oldest went
  });

  it("revoking a key drops only its tickets", () => {
    const s = createPhotoTickets();
    const mine = s.issue(ticket).token;
    const other = s.issue({ ...ticket, keyId: "o" }).token;
    s.dropForKey("k");
    expect(s.take(mine)).toBeUndefined();
    expect(s.take(other)).toBeDefined();
  });

  it("quotes for the shell", () => {
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });
});
