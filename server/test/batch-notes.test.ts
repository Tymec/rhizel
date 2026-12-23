import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, journalEntry, photo } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { packetFor } from "./packetHelpers.js";

// Notes on a seed batch: the same entries as a plant's, owned by the batch.
let t: TestApp;
let client: Client;
const { api, ok, room } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  client = await mcpClient(t, (await makeKey(t, "Claude Code")).token);
});
afterAll(async () => {
  await client?.close().catch(() => {});
  await t?.close();
});

async function batch() {
  const loc = await room();
  const vessel = (name: string, kind: string) =>
    ok("POST", "/api/vessels", { location_id: loc, name, kind, medium: "rockwool" }, 201);
  const tray = await vessel("Seed tray", "cube_tray");
  const pot = await vessel("Pot", "pot");
  const b = await ok(
    "POST",
    "/api/seed-batches",
    { vessel_id: tray.id, packet_id: await packetFor(t, "capsicum-annuum"), sown_count: 6 },
    201,
  );
  await ok("POST", `/api/seed-batches/${b.id}/counts`, { sprouted: 4, alive: 4 });
  return { id: b.id as string, pot: pot.id as string };
}
const notes = (id: string) => ok("GET", `/api/seed-batches/${id}/journal`);
const call = async (name: string, args: Record<string, unknown>) => {
  const res = await client.callTool({ name, arguments: args });
  return { isError: res.isError === true, text: (res.content as { text: string }[])[0]!.text };
};

describe("notes on a seed batch", () => {
  it("adds, lists newest first, edits, deletes and restores, and logs each on the batch", async () => {
    const b = await batch();
    const url = `/api/seed-batches/${b.id}/journal`;
    const old = await ok("POST", url, { text: "Sown shallow", at: "2026-01-02T10:00:00Z" }, 201);
    const note = await ok("POST", url, { text: "Lid off" }, 201);
    expect(await notes(b.id)).toMatchObject([
      { id: `journal:${note.id}`, kind: "journal", data: { text: "Lid off" } },
      { id: `journal:${old.id}`, data: { text: "Sown shallow" } },
    ]);
    await ok("PATCH", `${url}/${note.id}`, { text: "Lid off, misted" });
    await ok("DELETE", `${url}/${old.id}`, undefined, 204);
    expect(await notes(b.id)).toMatchObject([{ data: { text: "Lid off, misted" } }]);
    await ok("POST", `${url}/${old.id}/restore`, {}, 204);
    expect(await notes(b.id)).toHaveLength(2);
    const log = await t.db.select().from(activity).where(eq(activity.targetId, b.id));
    expect(log.filter((e) => e.action.startsWith("journal.")).map((e) => [e.action, e.targetType])).toEqual(
      expect.arrayContaining([
        ["journal.add", "batch"],
        ["journal.update", "batch"],
        ["journal.delete", "batch"],
        ["journal.restore", "batch"],
      ]),
    );
  });

  it("doesn't reach a note through another batch, or for a batch that isn't there", async () => {
    const [a, b] = [await batch(), await batch()];
    const note = await ok("POST", `/api/seed-batches/${a.id}/journal`, { text: "Mine" }, 201);
    expect((await api("DELETE", `/api/seed-batches/${b.id}/journal/${note.id}`)).statusCode).toBe(404);
    const none = "00000000-0000-4000-8000-000000000000";
    expect((await api("GET", `/api/seed-batches/${none}/journal`)).statusCode).toBe(404);
    expect((await api("POST", `/api/seed-batches/${none}/journal`, { text: "x" })).statusCode).toBe(404);
  });

  it("a done batch keeps its notes and can get one", async () => {
    const b = await batch();
    await ok("PATCH", `/api/seed-batches/${b.id}`, { status: "done" });
    await ok("POST", `/api/seed-batches/${b.id}/journal`, { text: "Good germination" }, 201);
    expect(await notes(b.id)).toHaveLength(1);
  });

  it("a note's photo shows in the Gallery under the batch", async () => {
    const b = await batch();
    const note = await ok("POST", `/api/seed-batches/${b.id}/journal`, { text: "Lid off" }, 201);
    const [row] = await t.db
      .insert(photo)
      .values({ ownerType: "journal", ownerId: note.id, takenAt: new Date(), file: "x.jpg", thumb: "x.thumb.jpg" })
      .returning();
    const mine = { id: row!.id, owner: expect.objectContaining({ type: "batch", id: b.id }) };
    expect((await ok("GET", `/api/gallery?batch=${b.id}`)).photos).toMatchObject([mine]);
    expect((await ok("GET", "/api/gallery?kind=batch")).photos).toContainEqual(expect.objectContaining(mine));
    expect((await ok("GET", "/api/gallery?kind=plant")).photos).not.toContainEqual(
      expect.objectContaining({ id: row!.id }),
    );
  });

  it("a graduated seedling's history counts the batch's notes; they stay with the batch", async () => {
    const b = await batch();
    const g = await ok("POST", `/api/seed-batches/${b.id}/graduate`, {
      plants: [{ name: "Pepper", target: { type: "vessel", id: b.pot } }],
    });
    const plantId = g.plants[0].id as string;
    const graduated = async () =>
      (await ok("GET", `/api/plants/${plantId}/timeline`)).filter((e: { kind: string }) => e.kind === "graduated");
    expect(await graduated()).toEqual([]);
    await ok("POST", `/api/seed-batches/${b.id}/journal`, { text: "One" }, 201);
    const two = await ok("POST", `/api/seed-batches/${b.id}/journal`, { text: "Two" }, 201);
    expect(await graduated()).toMatchObject([{ data: { batch_id: b.id, batch_notes: 2 } }]);
    await ok("DELETE", `/api/seed-batches/${b.id}/journal/${two.id}`, undefined, 204);
    expect(await graduated()).toMatchObject([{ data: { batch_notes: 1 } }]);
    expect(await t.db.select().from(journalEntry).where(eq(journalEntry.plantId, plantId))).toEqual([]);
  });

  it("undoing the graduation says the plant's notes move, and moves them", async () => {
    const b = await batch();
    await ok("POST", `/api/seed-batches/${b.id}/graduate`, {
      plants: [{ name: "Pepper", target: { type: "vessel", id: b.pot } }],
    });
    const log = (await ok("GET", "/api/activity?limit=20")).entries;
    const entry = log.find((e: { action: string }) => e.action === "batch.graduate");
    const [p] = (await ok("GET", "/api/plants")).filter((x: { name: string }) => x.name === "Pepper").slice(-1);
    await ok("POST", `/api/plants/${p.id}/journal`, { text: "First true leaves" }, 201);
    const check = await ok("GET", `/api/activity/${entry.id}/undo`);
    expect(JSON.stringify(check)).toContain("The note on Pepper moves to the batch");
    await ok("POST", `/api/activity/${entry.id}/undo`, { check: check.check });
    expect(await notes(b.id)).toMatchObject([{ data: { text: "First true leaves" } }]);
  });

  it("the export's notes name their batch", async () => {
    const b = await batch();
    const note = await ok("POST", `/api/seed-batches/${b.id}/journal`, { text: "Exported" }, 201);
    const json = (await api("GET", "/api/export.json")).json();
    expect(json.tables.journal).toContainEqual(
      expect.objectContaining({ id: note.id, batch_id: b.id, plant_id: null }),
    );
    expect((await api("GET", "/api/export/journal.csv")).body.split("\n")[0]).toContain("batch_id");
  });

  it("the assistant writes one and reads it back with the batch", async () => {
    const b = await batch();
    expect((await call("add_journal", { text: "x" })).isError).toBe(true);
    const added = await call("add_journal", { batch_id: b.id, text: "Misted" });
    expect(added.isError, added.text).toBe(false);
    const got = await call("get_batch", { batch_id: b.id });
    expect(JSON.parse(got.text).notes).toMatchObject([{ id: JSON.parse(added.text).id, text: "Misted" }]);
    expect(JSON.parse(got.text).notes_total).toBe(1);
  });
});
