import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let c: Client;
beforeAll(async () => {
  t = await makeTestApp();
  const dev = await t.app.inject({
    method: "PATCH",
    url: "/api/settings",
    headers: { cookie: t.cookie },
    payload: { developer_mode: true },
  });
  expect(dev.statusCode, dev.body).toBe(200);
  c = await mcpClient(t, (await makeKey(t, "Claude Code")).token);
});
afterAll(async () => {
  await c?.close();
  await t?.close();
});

const data = (note: string) => ({
  category: "broken",
  note,
  context: {
    route: "/plants",
    app_version: "0.9.0",
    viewport: { w: 390, h: 844 },
    dpr: 2,
    theme: { resolved: "light", appearance: "system" },
    user_agent: "test",
    console: [],
  },
});

/** A feedback item through the app's own route, with a picture when given. */
async function create(note: string, picture?: Buffer) {
  const boundary = "----fbmcp";
  const parts: Buffer[] = [
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="data"\r\n\r\n${JSON.stringify(data(note))}\r\n`,
    ),
  ];
  if (picture)
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="s.png"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      picture,
      Buffer.from("\r\n"),
    );
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  const res = await t.app.inject({
    method: "POST",
    url: "/api/feedback",
    headers: { cookie: t.cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat(parts as Uint8Array[]),
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as { id: string };
}
const png = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: "#3a7" } })
    .png()
    .toBuffer();

const text = (res: object, i = 0) => ((res as { content: { text: string }[] }).content[i] as { text: string }).text;

describe("feedback MCP tools", () => {
  it("lists the three tools", async () => {
    const names = (await c.listTools()).tools.map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(["list_feedback", "get_feedback", "mark_feedback_fixed"]));
  });

  it("lists open items by default and fixed on request", async () => {
    const a = await create("Open one");
    const b = await create("Fixed one");
    await c.callTool({ name: "mark_feedback_fixed", arguments: { feedback_id: b.id, fixed_note: "Done" } });

    const open = JSON.parse(text(await c.callTool({ name: "list_feedback", arguments: {} })));
    expect(open.map((x: { id: string }) => x.id)).toContain(a.id);
    expect(open.map((x: { id: string }) => x.id)).not.toContain(b.id);
    expect(open.find((x: { id: string }) => x.id === a.id)).toEqual({
      id: a.id,
      category: "broken",
      note: "Open one",
      status: "open",
      route: "/plants",
      created_at: expect.any(String),
    });

    const fixed = JSON.parse(text(await c.callTool({ name: "list_feedback", arguments: { status: "fixed" } })));
    const fixedIds = fixed.map((x: { id: string }) => x.id);
    expect(fixedIds).toContain(b.id);
    expect(fixedIds).not.toContain(a.id);
  });

  it("returns the note and a picture scaled to 1600px", async () => {
    const fb = await create("With picture", await png(2400, 1200));
    const res = await c.callTool({ name: "get_feedback", arguments: { feedback_id: fb.id } });
    const content = res.content as { type: string; text?: string; data?: string; mimeType?: string }[];
    expect(content.map((x) => x.type)).toEqual(["text", "image"]);
    expect(JSON.parse(content[0]!.text!)).toMatchObject({ id: fb.id, note: "With picture" });
    expect(content[1]!.mimeType).toBe("image/png");
    const meta = await sharp(Buffer.from(content[1]!.data!, "base64")).metadata();
    expect(meta.format).toBe("png");
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(1600);
  });

  it("returns text only without a picture", async () => {
    const fb = await create("No picture");
    const res = await c.callTool({ name: "get_feedback", arguments: { feedback_id: fb.id } });
    expect(res.content as unknown[]).toHaveLength(1);
    expect(JSON.parse(text(res))).not.toHaveProperty("image_missing");
  });

  it("says so when the picture file is gone", async () => {
    const fb = await create("Lost picture", await png(100, 100));
    await rm(join(t.photoDir, "feedback", `${fb.id}.png`));
    const res = await c.callTool({ name: "get_feedback", arguments: { feedback_id: fb.id } });
    expect(res.content as unknown[]).toHaveLength(1);
    expect(JSON.parse(text(res))).toMatchObject({ id: fb.id, image_missing: true });
  });

  it("marks an item fixed with a note, without touching Activity", async () => {
    const fb = await create("Fix me");
    const before = (await t.db.select().from(activity)).length;
    const res = await c.callTool({
      name: "mark_feedback_fixed",
      arguments: { feedback_id: fb.id, fixed_note: "Fixed in 0.9.1" },
    });
    expect(JSON.parse(text(res))).toMatchObject({ id: fb.id, status: "fixed", fixed_note: "Fixed in 0.9.1" });
    expect((await t.db.select().from(activity)).length).toBe(before);
  });

  it("refuses an unknown id readably", async () => {
    for (const name of ["get_feedback", "mark_feedback_fixed"]) {
      const res = await c.callTool({
        name,
        arguments: { feedback_id: "00000000-0000-4000-8000-000000000000", fixed_note: "x" },
      });
      expect(res.isError).toBe(true);
      expect(text(res)).toContain("No such feedback");
    }
  });
});
