import { Writable } from "node:stream";
import { DrizzleQueryError } from "drizzle-orm";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { registerErrorHandling } from "../src/errors.js";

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
