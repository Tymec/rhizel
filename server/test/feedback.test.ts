import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { DrizzleQueryError } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { feedback } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
beforeEach(async () => {
  await devMode(true);
});
afterAll(async () => {
  await t?.close();
});

const api = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  t.app.inject({
    method,
    url,
    headers: { cookie: t.cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

const devMode = async (on: boolean) => {
  const res = await api("PATCH", "/api/settings", { developer_mode: on });
  expect(res.statusCode, res.body).toBe(200);
};

const context = (extra: Record<string, unknown> = {}) => ({
  route: "/plants",
  app_version: "0.9.0",
  viewport: { w: 390, h: 844 },
  dpr: 2,
  theme: { resolved: "light", appearance: "system" },
  user_agent: "test",
  console: [],
  ...extra,
});
const input = (extra: Record<string, unknown> = {}) => ({
  category: "broken",
  note: "The button does nothing",
  context: context(),
  ...extra,
});

const png = (width = 390, height = 844) =>
  sharp({ create: { width, height, channels: 3, background: "#3a7" } })
    .png()
    .toBuffer();

function post(
  data: unknown,
  file?: { data: Buffer; type?: string },
  opts: { fileFirst?: boolean; extraFile?: boolean; raw?: string } = {},
) {
  const boundary = `----fb${Math.random().toString(16).slice(2)}`;
  const dataPart = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="data"\r\n\r\n${opts.raw ?? JSON.stringify(data)}\r\n`,
  );
  const filePart = (name: string) =>
    file
      ? [
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="s.png"\r\nContent-Type: ${file.type ?? "image/png"}\r\n\r\n`,
          ),
          file.data,
          Buffer.from("\r\n"),
        ]
      : [];
  const parts: Buffer[] = opts.fileFirst ? [...filePart("file"), dataPart] : [dataPart, ...filePart("file")];
  if (opts.extraFile) parts.push(...filePart("file2"));
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return t.app.inject({
    method: "POST",
    url: "/api/feedback",
    headers: { cookie: t.cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat(parts),
  });
}

const dir = () => join(t.photoDir, "feedback");
const files = async () => (existsSync(dir()) ? readdir(dir()) : []);

async function create(extra: Record<string, unknown> = {}, file?: Buffer) {
  const res = await post(input(extra), file ? { data: file } : undefined);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

describe("feedback", () => {
  it("refuses while developer mode is off", async () => {
    await devMode(false);
    const res = await post(input(), { data: await png() });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.message).toBe("Developer mode is off");
    expect(await t.db.select().from(feedback)).toHaveLength(0);
    expect(await files()).toEqual([]);
  });

  it("saves with a picture", async () => {
    await devMode(true);
    const fb = await create({}, await png());
    expect(fb).toMatchObject({ status: "open", width: 390, height: 844, category: "broken", fixed_note: null });
    expect(existsSync(join(dir(), `${fb.id}.png`))).toBe(true);
    const full = await api("GET", fb.image_url);
    expect(full.statusCode).toBe(200);
    expect(full.headers["content-type"]).toBe("image/png");
    expect(full.headers["cache-control"]).toBe("private, max-age=31536000, immutable");
    const thumb = await api("GET", fb.thumb_url);
    expect(thumb.headers["content-type"]).toBe("image/webp");
    const meta = await sharp(thumb.rawPayload).metadata();
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(320);
  });

  it("saves without a picture", async () => {
    const fb = await create({ context: context({ capture_error: "boom" }) });
    expect(fb.image_url).toBeNull();
    expect(fb.thumb_url).toBeNull();
    expect(fb.context.capture_error).toBe("boom");
    expect((await api("GET", `/api/feedback/${fb.id}/image`)).statusCode).toBe(404);
  });

  it("saves a big desktop capture", async () => {
    const fb = await create({}, await png(5120, 2880));
    expect(fb.width).toBe(5120);
  });

  it("refuses what isn't a PNG", async () => {
    const before = await files();
    const rows = (await t.db.select().from(feedback)).length;
    const jpeg = await sharp({ create: { width: 50, height: 50, channels: 3, background: "#fff" } })
      .jpeg()
      .toBuffer();
    for (const data of [jpeg, Buffer.from("not an image at all")]) {
      const res = await post(input(), { data });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toBe("That isn't a PNG screenshot");
    }
    expect(await files()).toEqual(before);
    expect(await t.db.select().from(feedback)).toHaveLength(rows);
  });

  it("says a PNG it can't decode couldn't be read", async () => {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const res = await post(input(), { data: Buffer.concat([sig, Buffer.from("garbage")]) });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("That screenshot couldn't be read");
  });

  it("refuses a screenshot over the pixel limit", async () => {
    const before = await files();
    const huge = await sharp({ create: { width: 8000, height: 6500, channels: 3, background: "#fff" } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    const res = await post(input(), { data: huge });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("That screenshot is too large");
    expect(await files()).toEqual(before);
  }, 30_000);

  it("removes the files when the insert fails", async () => {
    const before = await files();
    const rows = (await t.db.select().from(feedback)).length;
    const spy = vi.spyOn(t.app.db, "insert").mockImplementationOnce(() => {
      throw new Error("insert failed");
    });
    try {
      const res = await post(input(), { data: await png(100, 100) });
      expect(res.statusCode).toBe(500);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    expect(await files()).toEqual(before);
    expect(await t.db.select().from(feedback)).toHaveLength(rows);
  });

  it("cleans a lone surrogate in a console message before saving", async () => {
    const message = `cut ${"\u{1F331}".slice(0, 1)} here \uDC00 too`;
    const at = "2026-11-26T10:00:00.000Z";
    const fb = await create({ context: context({ console: [{ at, level: "error", message }] }) });
    expect(fb.context.console[0].message).toBe("cut \uFFFD here \uFFFD too");
    expect((await api("GET", `/api/feedback/${fb.id}`)).json().context.console[0].message).toBe(
      "cut \uFFFD here \uFFFD too",
    );
  });

  it("drops NULs from the note and the context before saving", async () => {
    const at = "2026-11-26T10:00:00.000Z";
    const fb = await create({
      note: "bro\u0000ken",
      context: context({
        console: [{ at, level: "warn", message: "a\u0000b" }],
        capture_error: "c\u0000d",
        user_agent: "ua\u0000",
        route: "/pl\u0000ants",
        app_version: "0.9\u0000.0",
      }),
    });
    expect(fb.note).toBe("broken");
    expect(fb.context).toMatchObject({
      console: [{ message: "ab" }],
      capture_error: "cd",
      user_agent: "ua",
      route: "/plants",
      app_version: "0.9.0",
    });
  });

  it("refuses a note that is only NULs", async () => {
    const res = await post(input({ note: "\u0000\u0000" }));
    expect(res.statusCode).toBe(400);
  });

  it("drops NULs and lone surrogates from the fixed note", async () => {
    const fb = await create();
    const res = await api("PATCH", `/api/feedback/${fb.id}`, { status: "fixed", fixed_note: "do\u0000ne \uD800" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().fixed_note).toBe("done \uFFFD");
    const blank = await api("PATCH", `/api/feedback/${fb.id}`, { status: "fixed", fixed_note: "\u0000" });
    expect(blank.statusCode).toBe(400);
  });

  it("answers 400 when Postgres refuses the text anyway", async () => {
    for (const code of ["22P05", "22021"]) {
      const cause = Object.assign(new Error("unsupported Unicode escape sequence"), { code });
      const spy = vi.spyOn(t.app.db, "insert").mockImplementationOnce(() => {
        throw new DrizzleQueryError('insert into "feedback"', [], cause);
      });
      try {
        const res = await post(input());
        expect(res.statusCode).toBe(400);
        expect(res.json().error).toMatchObject({
          code: "invalid_input",
          message: "The note or details have characters that can't be saved",
        });
      } finally {
        spy.mockRestore();
      }
    }
  });

  it("accepts the file before the data field", async () => {
    const res = await post(input(), { data: await png(100, 100) }, { fileFirst: true });
    expect(res.statusCode, res.body).toBe(201);
  });

  it("refuses a second file", async () => {
    const before = await files();
    const res = await post(input(), { data: await png(100, 100) }, { extraFile: true });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("Send one screenshot and the data field");
    expect(await files()).toEqual(before);
  });

  it("refuses an oversize data field", async () => {
    const res = await post(null, undefined, { raw: JSON.stringify(input({ note: "x".repeat(1_100_000) })) });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("The note and details are too long");
  });

  it("answers 404 when the image file is missing", async () => {
    const fb = await create({}, await png(100, 100));
    await rm(join(dir(), `${fb.id}.png`));
    const res = await api("GET", fb.image_url);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.message).toBe("That feedback's image is missing");
  });

  it("refuses a bad body", async () => {
    expect((await post(input({ note: "   " }))).statusCode).toBe(400);
    expect((await post(input({ category: "nope" }))).statusCode).toBe(400);
  });

  it("refuses an oversize file", async () => {
    const before = await files();
    const res = await post(input(), { data: Buffer.alloc(15 * 1024 * 1024 + 1) });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("Screenshots can be at most 15 MB");
    expect(await files()).toEqual(before);
  });

  it("lists open first, newest first, and filters", async () => {
    await t.db.delete(feedback);
    const a = await create({ note: "a" });
    const b = await create({ note: "b" });
    const c = await create({ note: "c" });
    await api("PATCH", `/api/feedback/${b.id}`, { status: "fixed", fixed_note: "done" });
    const all = (await api("GET", "/api/feedback")).json();
    expect(all.map((x: { id: string }) => x.id)).toEqual([c.id, a.id, b.id]);
    const fixed = (await api("GET", "/api/feedback?status=fixed")).json();
    expect(fixed.map((x: { id: string }) => x.id)).toEqual([b.id]);
    const open = (await api("GET", "/api/feedback?status=open")).json();
    expect(open).toHaveLength(2);
    expect((await api("GET", `/api/feedback/${a.id}`)).json().note).toBe("a");
    expect((await api("GET", "/api/feedback/00000000-0000-4000-8000-000000000000")).statusCode).toBe(404);
  });

  it("marks fixed and reopens", async () => {
    const fb = await create();
    const fixed = (
      await api("PATCH", `/api/feedback/${fb.id}`, { status: "fixed", fixed_note: "Shipped in 0.9" })
    ).json();
    expect(fixed).toMatchObject({ status: "fixed", fixed_note: "Shipped in 0.9" });
    expect(fixed.fixed_at).toBeTruthy();
    const open = (await api("PATCH", `/api/feedback/${fb.id}`, { status: "open" })).json();
    expect(open).toMatchObject({ status: "open", fixed_note: null, fixed_at: null });
    expect(open.updated_at >= fb.updated_at).toBe(true);
  });

  it("delete removes the files, and works with them already gone", async () => {
    const fb = await create({}, await png(100, 100));
    expect(await files()).toContain(`${fb.id}.png`);
    expect((await api("DELETE", `/api/feedback/${fb.id}`)).statusCode).toBe(204);
    expect(await files()).not.toContain(`${fb.id}.png`);
    expect(await files()).not.toContain(`${fb.id}.thumb.webp`);
    expect((await api("GET", `/api/feedback/${fb.id}`)).statusCode).toBe(404);

    const gone = await create({}, await png(100, 100));
    await rm(join(dir(), `${gone.id}.png`));
    expect((await api("DELETE", `/api/feedback/${gone.id}`)).statusCode).toBe(204);
  });

  it("reads still work with developer mode off", async () => {
    const fb = await create();
    await devMode(false);
    expect((await api("GET", "/api/feedback")).statusCode).toBe(200);
    expect((await api("GET", `/api/feedback/${fb.id}`)).statusCode).toBe(200);
    expect((await api("PATCH", `/api/feedback/${fb.id}`, { status: "fixed", fixed_note: "x" })).statusCode).toBe(200);
    expect((await api("DELETE", `/api/feedback/${fb.id}`)).statusCode).toBe(204);
  });
});
