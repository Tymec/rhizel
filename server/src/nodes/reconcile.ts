import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { node } from "../db/schema.js";
import { SERVER_USER, simulatedTextname } from "../ingest/broker.js";
import { instanceId } from "../settings/service.js";
import type { NodesRuntime } from "./runtime.js";

/**
 * Logins vs the database (design §4): the broker's file is the truth for passwords, the database for which nodes
 * exist. A simulated node without a login gets it back (the server keeps its password); a simulated login whose
 * node is gone is deleted; a real node without one is flagged (it needs a new password). Logins the database doesn't
 * know are otherwise left alone: the script makes those.
 */
export async function reconcile(
  db: Db,
  rt: NodesRuntime,
): Promise<{ recreated: string[]; deleted: string[]; missing: string[] }> {
  const clients = new Set(await rt.broker.listClients());
  const rows = await db.select().from(node).where(sql`${node.status} <> 'removed'`);
  const known = new Set((await db.select({ id: node.id }).from(node)).map((r) => r.id));
  const out = { recreated: [] as string[], deleted: [] as string[], missing: [] as string[] };
  const instance = await instanceId(db);

  for (const r of rows) {
    if (clients.has(r.id)) continue;
    const password = (r.sim as { password?: string } | null)?.password;
    if (r.simulated && password) {
      await rt.broker.createNode(r.id, password, { simulatedBy: instance });
      out.recreated.push(r.id);
    } else if (!r.simulated) out.missing.push(r.id);
  }
  for (const c of clients) {
    if (c === SERVER_USER || (known.has(c) && !(await isSimGone(db, c)))) continue;
    // Only this instance's own simulated logins: another Rhizel may share the broker.
    if ((await rt.broker.getClient(c))?.textname === simulatedTextname(instance)) {
      await rt.broker.deleteNode(c);
      out.deleted.push(c);
    }
  }
  rt.missingLogins.clear();
  for (const id of out.missing) rt.missingLogins.add(id);
  return out;
}

/** A simulated node that was removed: its login should be gone too. */
async function isSimGone(db: Db, id: string): Promise<boolean> {
  const [r] = await db.select({ status: node.status, simulated: node.simulated }).from(node).where(eq(node.id, id));
  return Boolean(r?.simulated && r.status === "removed");
}
