import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema, type ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let token: string;
const { ok, room, tote } = careApi(() => t);
const opened: Client[] = [];

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  token = (await makeKey(t, "Claude Code")).token;
});
afterAll(async () => {
  for (const c of opened) await c.close().catch(() => {});
  await t?.close();
});

/** A client that answers elicitation with `answer` (or one without elicitation when answer is undefined). */
async function client(answer?: ElicitResult) {
  const c = await mcpClient(t, token, answer ? { capabilities: { capabilities: { elicitation: {} } } } : {});
  if (answer) c.setRequestHandler(ElicitRequestSchema, async () => answer);
  opened.push(c);
  return c;
}
const leak = async (c: Client, args: Record<string, unknown>) => {
  const res = await c.callTool({ name: "record_leak_test", arguments: args });
  return { isError: res.isError === true, text: (res.content as { text: string }[])[0]!.text };
};
const statusOf = async (id: string) => (await ok("GET", `/api/systems/${id}`)).status as string;
const leakEntry = async (id: string) =>
  (
    await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.targetId, id), eq(activity.action, "system.leak_test")))
  )[0];

describe("record_leak_test (MB design §6.6)", () => {
  it("with elicitation: a yes from the grower records it", async () => {
    const sys = await tote(await room());
    const c = await client({ action: "accept", content: { passed: true, own_alarm: true } });
    const r = await leak(c, { system_id: sys.id });
    expect(r.isError, r.text).toBe(false);
    expect(await statusOf(sys.id)).toBe("active");
    const e = await leakEntry(sys.id);
    expect(e!.actorType).toBe("assistant");
    expect(e!.data).toMatchObject({ confirmation: { method: "elicitation", passed: true, own_alarm: true } });
    expect((e!.data as { confirmed: string }).confirmed).toBeTruthy();
  });

  it("with elicitation: decline, cancel, a no, or no alarm off the rack records nothing", async () => {
    for (const answer of [
      { action: "decline" },
      { action: "cancel" },
      { action: "accept", content: { passed: false, own_alarm: true } },
      { action: "accept", content: { passed: true, own_alarm: false } },
    ] as ElicitResult[]) {
      const sys = await tote(await room());
      const r = await leak(await client(answer), { system_id: sys.id });
      expect(r.isError, JSON.stringify(answer)).toBe(true);
      expect(await statusOf(sys.id)).toBe("commissioning");
      expect(await leakEntry(sys.id)).toBeUndefined();
    }
  });

  it("with elicitation: a quote from the assistant is not enough", async () => {
    const sys = await tote(await room());
    const c = await client({ action: "accept", content: { passed: true, own_alarm: true } });
    const r = await leak(c, { system_id: sys.id, owner_confirmation: "yes it passed", own_alarm: true });
    expect(r.isError).toBe(true);
    expect(await statusOf(sys.id)).toBe("commissioning");
  });

  it("without elicitation: needs the grower's own words, then records how", async () => {
    const sys = await tote(await room());
    const c = await client();
    expect((await leak(c, { system_id: sys.id, own_alarm: true })).isError).toBe(true);
    expect((await leak(c, { system_id: sys.id, owner_confirmation: "  ", own_alarm: true })).isError).toBe(true);
    expect(await statusOf(sys.id)).toBe("commissioning");
    const r = await leak(c, {
      system_id: sys.id,
      owner_confirmation: "towels are dry and the level hasn't moved, alarm is under it",
      own_alarm: true,
    });
    expect(r.isError, r.text).toBe(false);
    expect((await leakEntry(sys.id))!.data).toMatchObject({
      confirmation: {
        method: "quote",
        owner_confirmation: "towels are dry and the level hasn't moved, alarm is under it",
      },
    });
  });

  it("refuses a pass time in the future", async () => {
    const sys = await tote(await room());
    const c = await client({ action: "accept", content: { passed: true, own_alarm: true } });
    const r = await leak(c, { system_id: sys.id, passed_at: "2099-01-01T00:00:00Z" });
    expect(r.isError).toBe(true);
    expect(await statusOf(sys.id)).toBe("commissioning");
  });

  it("refuses an impossible pass time before asking the grower", async () => {
    const sys = await tote(await room());
    for (const passed_at of ["2099-01-01T00:00:00Z", "2001-01-01T00:00:00Z"]) {
      let asked = false;
      const c = await mcpClient(t, token, { capabilities: { capabilities: { elicitation: {} } } });
      c.setRequestHandler(ElicitRequestSchema, async () => {
        asked = true;
        return { action: "accept", content: { passed: true, own_alarm: true } };
      });
      opened.push(c);
      const r = await leak(c, { system_id: sys.id, passed_at });
      expect(r.isError).toBe(true);
      expect(asked).toBe(false);
    }
    expect(await statusOf(sys.id)).toBe("commissioning");
  });
});
