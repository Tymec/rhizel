import http from "node:http";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentActor, registerActorHook } from "../src/activity/context.js";

/**
 * A real server and one keep-alive connection: `enterWith` sticks to the async context, so a request
 * must never see the previous request's actor (app.inject opens no sockets, so it can't show this).
 */
const app = Fastify();
app.decorateRequest("session", null as never);
app.addHook("onRequest", (req, _reply, done) => {
  const authed = req.headers["x-test-auth"] === "yes";
  (req as unknown as { session: unknown }).session = {
    get: (k: string) => (k === "authenticated" ? authed : undefined),
  };
  done();
});
registerActorHook(app);
app.get("/api/who", async () => ({ actor: currentActor() ?? null }));
app.post("/api/who", async () => ({ actor: currentActor() ?? null }));

let port = 0;
beforeAll(async () => {
  await app.listen({ port: 0, host: "127.0.0.1" });
  port = (app.server.address() as { port: number }).port;
});
afterAll(async () => {
  await app.close();
});

const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
function who(method: string, authed: boolean): Promise<{ actor: { type: string } | null }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: "/api/who", method, agent, headers: authed ? { "x-test-auth": "yes" } : {} },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve(JSON.parse(body)));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("actor per request", () => {
  it("a request on a reused connection doesn't inherit the last actor", async () => {
    expect((await who("POST", true)).actor?.type).toBe("user");
    expect((await who("GET", false)).actor).toBeNull();
    expect((await who("POST", false)).actor).toBeNull();
    expect((await who("GET", true)).actor?.type).toBe("user");
  });
});
