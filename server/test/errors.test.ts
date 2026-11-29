import { Writable } from "node:stream";
import { DrizzleQueryError } from "drizzle-orm";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { registerErrorHandling } from "../src/errors.js";
import { run } from "../src/mcp/tools/result.js";

describe("500 handler", () => {
  it("logs the failed query but never its parameters", async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const app = Fastify({ logger: { level: "error", stream } });
    registerErrorHandling(app);
    const cause = Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" });
    app.get("/boom", async () => {
      throw new DrizzleQueryError('insert into "access_key" ("hash") values ($1)', ["s3cret-hash-value"], cause);
    });
    const res = await app.inject({ method: "GET", url: "/boom" });
    await app.close();

    expect(res.statusCode).toBe(500);
    const log = lines.join("");
    expect(log).toContain("unhandled error");
    expect(log).toContain('insert into \\"access_key\\"');
    expect(log).toContain("23505");
    expect(log).not.toContain("s3cret-hash-value");
  });
});

describe("foreign key violations", () => {
  it("are a 409 asking to reload, not a 500", async () => {
    const app = Fastify();
    registerErrorHandling(app);
    const cause = Object.assign(new Error("photo points at a plant that is gone"), { code: "23503" });
    app.get("/gone", async () => {
      throw new DrizzleQueryError('insert into "photo" ("owner_id") values ($1)', ["x"], cause);
    });
    const res = await app.inject({ method: "GET", url: "/gone" });
    await app.close();
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: { code: "conflict", message: "What this was for has just been removed. Reload and try again." },
    });
  });

  it("are a readable refusal for an assistant", async () => {
    const cause = Object.assign(new Error("task points at a plant that is gone"), { code: "23503" });
    const out = await run(async () => {
      throw new DrizzleQueryError('insert into "task" ("scope_id") values ($1)', ["x"], cause);
    });
    expect(out).toEqual({
      isError: true,
      content: [{ type: "text", text: "What this was for has just been removed. Reload and try again." }],
    });
  });
});
