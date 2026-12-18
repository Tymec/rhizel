import {
  type ExtLoginInput,
  ExtLoginInputSchema,
  type ExtLoginMadeView,
  type ExtLoginPatch,
  ExtLoginPatchSchema,
  type ExtLoginView,
} from "@rhizel/shared";
import { asc, eq, sql } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Db, Executor } from "../db/client.js";
import { extLogin } from "../db/schema.js";
import { ConflictError, HttpError, invalid, isUniqueViolation, NotFoundError } from "../errors.js";
import type { BrokerAdmin, RoleAcl } from "../ingest/broker.js";
import { makeLoginPassword } from "../ingest/password.js";
import { instanceId } from "../settings/service.js";

/**
 * Broker logins for external devices (MQ): each has its own role, `rhizel-ext-<id>`, that lets it publish and
 * subscribe under its prefixes and nowhere else (never under rhizel/, which the prefix rules refuse). The password
 * is shown once and never stored: the broker keeps only its hash.
 */

export const LOGIN_MESSAGES = {
  noLogin: "No such broker login",
  noBroker: "Rhizel has no MQTT broker set up (MQTT_URL)",
  down: "The broker isn't reachable right now. Try again in a moment.",
  foreign: "The broker has another login with this name. Delete this one and add it again.",
  heldElsewhere: "Another Rhizel on this broker holds this login. Take it over to give it a new password here.",
};

/** The 409 code a new password answers when another Rhizel holds the login: the app asks, then sends `take_over`. */
export const HELD_ELSEWHERE = "held_elsewhere" as const;

/** What logins need of the broker connection: the node runtime's admin channel. */
export type LoginBroker = { broker: BrokerAdmin; client: { connected: boolean } };

export const loginRole = (id: string) => `rhizel-ext-${id}`;
const TEXTNAME_PREFIX = "Rhizel external login ";
export const loginTextname = (instance: string) => `${TEXTNAME_PREFIX}${instance}`;
/** A broker login another Rhizel instance made (its textname names that instance, not this one). */
const isOtherRhizel = (textname: string | null | undefined, mine: string) =>
  !!textname && textname.startsWith(TEXTNAME_PREFIX) && textname !== mine;
const ROLE_PREFIX = "rhizel-ext-";

/** Publish and subscribe under each prefix (`p/#` also matches `p` itself). */
export function loginAcls(prefixes: readonly string[]): RoleAcl[] {
  return prefixes.flatMap((p) => [
    { acltype: "publishClientSend", topic: `${p}/#` },
    { acltype: "subscribePattern", topic: `${p}/#` },
  ]);
}

function ready(b: LoginBroker | null): LoginBroker {
  if (!b) throw new HttpError(503, "unavailable", LOGIN_MESSAGES.noBroker);
  if (!b.client.connected) throw new HttpError(503, "unavailable", LOGIN_MESSAGES.down);
  return b;
}

/** A broker command that failed (or timed out) is the broker being unreachable, for the grower. */
async function onBroker<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(503, "unavailable", LOGIN_MESSAGES.down);
  }
}

type LoginRow = typeof extLogin.$inferSelect;

/**
 * Every change to logins and reconcile take this lock first, in their transaction. Without it a reconcile that lists
 * the broker's logins while a new login's row isn't committed yet would delete that login as an orphan (and the
 * password just shown would never work), or flag a password made a moment ago as missing.
 */
const lockLogins = (tx: Executor) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('external:logins'))`);

const view = (r: LoginRow): ExtLoginView => ({
  id: r.id,
  name: r.name,
  username: r.username,
  prefixes: r.prefixes,
  created_at: r.createdAt.toISOString(),
  password_set_at: r.passwordSetAt ? r.passwordSetAt.toISOString() : null,
  needs_password: r.passwordSetAt === null || r.heldElsewhere,
  held_elsewhere: r.heldElsewhere,
});

const loginRef = (r: { id: string; name: string }) => ({ type: "external_login", id: r.id, label: r.name });

export async function loginViews(db: Executor): Promise<ExtLoginView[]> {
  return (await db.select().from(extLogin).orderBy(asc(extLogin.name), asc(extLogin.id))).map(view);
}

/** `ext-<name as a slug>`, `-2`, `-3` … when the database or the broker already has it. */
function slug(name: string): string {
  const parts = name
    .normalize("NFKD")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const s = parts.join("-").slice(0, 34);
  return s.endsWith("-") ? s.slice(0, -1) : s || "device";
}

async function freeUsername(tx: Executor, broker: BrokerAdmin, name: string): Promise<string> {
  const taken = new Set([
    ...(await tx.select({ u: extLogin.username }).from(extLogin)).map((r) => r.u),
    ...(await onBroker(() => broker.listClients())),
  ]);
  const base = `ext-${slug(name)}`;
  for (let n = 1; ; n++) {
    const u = n === 1 ? base : `${base}-${n}`;
    if (!taken.has(u)) return u;
  }
}

/** The role holds exactly these rules. Only a real difference touches it: each change disconnects its logins. */
async function syncRole(broker: BrokerAdmin, rolename: string, prefixes: readonly string[]): Promise<boolean> {
  const want = loginAcls(prefixes);
  const key = (a: RoleAcl) => `${a.acltype} ${a.topic}`;
  let have = await broker.getRoleAcls(rolename);
  if (!have) {
    await broker.createRole(rolename);
    have = [];
  }
  const wantKeys = new Set(want.map(key));
  const haveKeys = new Set(have.filter((a) => a.allow !== false).map(key));
  let changed = false;
  for (const a of have)
    if (!wantKeys.has(key(a)) || a.allow === false) {
      await broker.removeRoleAcl(rolename, a);
      changed = true;
    }
  for (const a of want)
    if (!haveKeys.has(key(a))) {
      await broker.addRoleAcl(rolename, a);
      changed = true;
    }
  return changed;
}

/**
 * A new login. The database row and the broker login are made together: a broker that fails rolls the row back,
 * and a broker login left by a commit that failed is removed by the next reconcile (it has this instance's name).
 */
export async function createLogin(db: Db, b: LoginBroker | null, input: ExtLoginInput): Promise<ExtLoginMadeView> {
  const { broker } = ready(b);
  const p = ExtLoginInputSchema.safeParse(input);
  if (!p.success) throw invalid(p.error.issues[0]?.message ?? "Check the login");
  const instance = await instanceId(db);
  const password = makeLoginPassword();
  const row = await db
    .transaction(async (tx) => {
      await lockLogins(tx);
      const username = await freeUsername(tx, broker, p.data.name);
      const [row] = await tx
        .insert(extLogin)
        .values({ name: p.data.name, username, prefixes: p.data.prefixes, passwordSetAt: clockNow() })
        .returning();
      await onBroker(async () => {
        await syncRole(broker, loginRole(row!.id), row!.prefixes);
        try {
          await broker.createClient(username, password, {
            roles: [loginRole(row!.id)],
            textname: loginTextname(instance),
          });
        } catch (err) {
          // The row rolls back: its role would be left on the broker with no login to remove it later.
          await broker.deleteRole(loginRole(row!.id)).catch(() => {});
          throw err;
        }
      });
      await record(tx, {
        action: "external_login.create",
        target: loginRef(row!),
        data: { username, prefixes: row!.prefixes },
      });
      return row!;
    })
    .catch((err: unknown) => {
      if (isUniqueViolation(err, "ext_login_username_unique"))
        throw new ConflictError("Try again: that name was just taken");
      throw err;
    });
  return { login: view(row), password };
}

/** A new name or new prefixes. New prefixes change the role, which disconnects the devices using it once. */
export async function updateLogin(
  db: Db,
  b: LoginBroker | null,
  id: string,
  patch: ExtLoginPatch,
): Promise<ExtLoginView> {
  const p = ExtLoginPatchSchema.safeParse(patch);
  if (!p.success) throw invalid(p.error.issues[0]?.message ?? "Check the login");
  const needsBroker = p.data.prefixes !== undefined;
  const broker = needsBroker ? ready(b).broker : null;
  const row = await db.transaction(async (tx) => {
    await lockLogins(tx);
    const [old] = await tx.select().from(extLogin).where(eq(extLogin.id, id)).for("update");
    if (!old) throw new NotFoundError(LOGIN_MESSAGES.noLogin);
    const [row] = await tx
      .update(extLogin)
      .set({
        ...(p.data.name !== undefined && { name: p.data.name }),
        ...(p.data.prefixes !== undefined && { prefixes: p.data.prefixes }),
      })
      .where(eq(extLogin.id, id))
      .returning();
    if (broker) await onBroker(() => syncRole(broker, loginRole(id), row!.prefixes));
    const diff = changes(old, row!, ["name", "prefixes"]);
    if (diff) await record(tx, { action: "external_login.update", target: loginRef(row!), data: { changes: diff } });
    return row!;
  });
  return view(row);
}

/**
 * A new password (shown once). A login the broker lost (a restore onto a new broker) is made again. A login another
 * Rhizel on the same broker holds (a restore onto a new Rhizel sharing the old broker) is refused (409
 * `held_elsewhere`) unless `takeOver`: then this instance takes it (new password, its own role and name on it; the
 * other instance's role is only taken off this login, never deleted). A broker login Rhizel didn't make is never
 * touched (409). Node logins can't be reached: an external login's username is always `ext-…`.
 */
export async function newLoginPassword(
  db: Db,
  b: LoginBroker | null,
  id: string,
  opts: { takeOver?: boolean } = {},
): Promise<{ password: string }> {
  const { broker } = ready(b);
  const instance = await instanceId(db);
  const mine = loginTextname(instance);
  const password = makeLoginPassword();
  await db.transaction(async (tx) => {
    await lockLogins(tx);
    const [row] = await tx.select().from(extLogin).where(eq(extLogin.id, id)).for("update");
    if (!row) throw new NotFoundError(LOGIN_MESSAGES.noLogin);
    let tookOver = false;
    await onBroker(async () => {
      const client = await broker.getClient(row.username);
      if (client && client.textname !== mine) {
        if (!isOtherRhizel(client.textname, mine)) throw new ConflictError(LOGIN_MESSAGES.foreign);
        if (!opts.takeOver) throw new HttpError(409, HELD_ELSEWHERE, LOGIN_MESSAGES.heldElsewhere);
        tookOver = true;
      }
      await syncRole(broker, loginRole(id), row.prefixes);
      if (client) {
        await broker.setPassword(row.username, password);
        if (tookOver) {
          await broker.setClientTextname(row.username, mine);
          for (const old of client.roles.filter((x) => x.startsWith(ROLE_PREFIX) && x !== loginRole(id)))
            await broker.removeClientRole(row.username, old);
        }
        if (!client.roles.includes(loginRole(id))) await broker.addClientRole(row.username, loginRole(id));
      } else
        await broker.createClient(row.username, password, {
          roles: [loginRole(id)],
          textname: mine,
        });
    });
    await tx.update(extLogin).set({ passwordSetAt: clockNow(), heldElsewhere: false }).where(eq(extLogin.id, id));
    await record(tx, {
      action: "external_login.password",
      target: loginRef(row),
      data: tookOver ? { took_over: true } : {},
    });
  });
  return { password };
}

/** Removes the login from the broker (its devices are disconnected) and from Rhizel. */
export async function deleteLogin(db: Db, b: LoginBroker | null, id: string): Promise<void> {
  const { broker } = ready(b);
  const instance = await instanceId(db);
  await db.transaction(async (tx) => {
    await lockLogins(tx);
    const [row] = await tx.select().from(extLogin).where(eq(extLogin.id, id)).for("update");
    if (!row) throw new NotFoundError(LOGIN_MESSAGES.noLogin);
    await tx.delete(extLogin).where(eq(extLogin.id, id));
    await onBroker(async () => {
      // Never another Rhizel's login that happens to have the same name.
      if ((await broker.getClient(row.username))?.textname === loginTextname(instance))
        await broker.deleteClient(row.username);
      await broker.deleteRole(loginRole(id));
    });
    await record(tx, { action: "external_login.delete", target: loginRef(row), data: { username: row.username } });
  });
}

type Reconciled = { missing: string[]; heldElsewhere: string[]; deleted: string[]; synced: string[] };

/**
 * Logins vs the broker, after connecting, hourly and after a restore. The broker is the truth for passwords and the
 * database for which logins exist: a login the broker lacks is flagged as needing a new password, one it holds for
 * another Rhizel also as `held_elsewhere` (a new password then needs `take_over`); one it has gets its role's
 * rules back in step; this instance's broker logins without a row are deleted. Node logins and other instances'
 * logins are never touched. Holds the logins' lock throughout, so it never sees a login half made.
 */
export async function reconcileLogins(db: Db, broker: BrokerAdmin): Promise<Reconciled> {
  const out: Reconciled = { missing: [], heldElsewhere: [], deleted: [], synced: [] };
  const instance = await instanceId(db);
  const mine = loginTextname(instance);
  return db.transaction(async (tx) => {
    await lockLogins(tx);
    return reconcileLocked(tx, broker, mine, out);
  });
}

async function reconcileLocked(db: Executor, broker: BrokerAdmin, mine: string, out: Reconciled): Promise<Reconciled> {
  const clients = new Set(await broker.listClients());
  const rows = await db.select().from(extLogin);
  const names = new Set(rows.map((r) => r.username));
  for (const r of rows) {
    const client = clients.has(r.username) ? await broker.getClient(r.username) : null;
    if (!client || client.textname !== mine) {
      const elsewhere = isOtherRhizel(client?.textname, mine);
      (elsewhere ? out.heldElsewhere : out.missing).push(r.username);
      if (r.passwordSetAt || r.heldElsewhere !== elsewhere)
        await db.update(extLogin).set({ passwordSetAt: null, heldElsewhere: elsewhere }).where(eq(extLogin.id, r.id));
      continue;
    }
    if (r.heldElsewhere) await db.update(extLogin).set({ heldElsewhere: false }).where(eq(extLogin.id, r.id));
    const role = loginRole(r.id);
    let changed = await syncRole(broker, role, r.prefixes);
    if (!client.roles.includes(role)) {
      await broker.addClientRole(r.username, role);
      changed = true;
    }
    // A restore can bring the same name back under a new id: drop the old id's role.
    for (const old of client.roles.filter((x) => x.startsWith(ROLE_PREFIX) && x !== role)) {
      await broker.removeClientRole(r.username, old);
      await broker.deleteRole(old);
      changed = true;
    }
    if (changed) out.synced.push(r.username);
  }
  for (const c of clients) {
    if (names.has(c) || !c.startsWith("ext-")) continue;
    const client = await broker.getClient(c);
    if (client?.textname !== mine) continue;
    await broker.deleteClient(c);
    for (const role of client.roles.filter((x) => x.startsWith(ROLE_PREFIX))) await broker.deleteRole(role);
    out.deleted.push(c);
  }
  return out;
}
