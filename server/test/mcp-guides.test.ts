import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema, type ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let token: string;
let c: Client;
const h = careApi(() => t);
const opened: Client[] = [];

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  token = (await makeKey(t, "Claude Code")).token;
  c = await mcpClient(t, token);
  opened.push(c);
});
afterAll(async () => {
  for (const x of opened) await x.close().catch(() => {});
  await t?.close();
});

const call = async (name: string, args: Record<string, unknown>, client = c) => {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  if (res.isError) return { isError: true as const, text };
  return { isError: false as const, text, json: JSON.parse(text) };
};
const okCall = async (name: string, args: Record<string, unknown>, client = c) => {
  const r = await call(name, args, client);
  if (r.isError) throw new Error(`${name}: ${r.text}`);
  return r.json;
};
const answering = async (answer: ElicitResult) => {
  const x = await mcpClient(t, token, { capabilities: { capabilities: { elicitation: {} } } });
  x.setRequestHandler(ElicitRequestSchema, async () => answer);
  opened.push(x);
  return x;
};

describe("MCP care guides", () => {
  it("writes, finds, reads and changes guides under the key's name, and undoes", async () => {
    const sys = await h.tote(await h.room("Office"));
    const p = await h.plant({ type: "site", id: sys.sites[0]!.id }, { name: "Basil 3" });
    const g = await okCall("add_guide", {
      title: "Basil basics",
      body: "Pinch the tips",
      covers_type: "plant",
      covers_id: p.id,
      reason: "You asked",
    });
    expect(g).toMatchObject({ covers: { name: "Basil 3" }, changed_by: { type: "assistant", label: "Claude Code" } });
    expect((await okCall("list_guides", { for_type: "plant", for_id: p.id })).map((x: { id: string }) => x.id)).toEqual(
      [g.id],
    );
    expect((await call("list_guides", { for_type: "plant" })).isError).toBe(true);
    expect(await okCall("get_plant", { id: p.id })).toMatchObject({ guides: 1 });
    expect(await okCall("find", { query: "basil basics", kinds: ["guide"] })).toMatchObject({
      matches: [{ kind: "guide", id: g.id, where: "Basil 3" }],
    });

    const changed = await okCall("update_guide", {
      guide_id: g.id,
      body: "Pinch often",
      expected_updated_at: g.updated_at,
    });
    expect((await okCall("get_guide", { guide_id: g.id })).body).toBe("Pinch often");
    expect((await call("update_guide", { guide_id: g.id, body: "x", expected_updated_at: g.updated_at })).isError).toBe(
      true,
    );
    expect((await call("update_guide", { guide_id: g.id, covers_type: "plant" })).isError).toBe(true);
    expect(changed.title).toBe("Basil basics");

    const activity = await h.ok("GET", `/api/activity?target_type=guide&target_id=${g.id}`);
    const update = activity.entries.find((e: { action: string }) => e.action === "guide.update");
    expect(update.actor.label).toBe("Claude Code");
    await okCall("undo", { entry_id: update.id }, await answering({ action: "accept", content: { confirm: true } }));
    expect((await okCall("get_guide", { guide_id: g.id })).body).toBe("Pinch the tips");
  });

  it("deletes only when the grower confirms", async () => {
    const g = await okCall("add_guide", { title: "Doomed", covers_type: "location", covers_id: await h.room() });
    expect((await call("delete_guide", { guide_id: g.id })).isError).toBe(true);
    const no = await answering({ action: "decline" });
    expect((await call("delete_guide", { guide_id: g.id }, no)).isError).toBe(true);
    expect((await call("get_guide", { guide_id: g.id })).isError).toBe(false);
    const yes = await answering({ action: "accept", content: { confirm: true } });
    expect(await okCall("delete_guide", { guide_id: g.id }, yes)).toEqual({ deleted: true });
    expect((await call("get_guide", { guide_id: g.id })).isError).toBe(true);
  });
});
