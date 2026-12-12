import type { WelcomeView } from "@rhizel/shared";
import { asc, eq } from "drizzle-orm";
import { plantHome } from "../care/logs.js";
import type { Executor } from "../db/client.js";
import { location, maintenance, notifyTarget, plant, pushDevice, setting, system, vessel } from "../db/schema.js";

/** UI state, not a preference: kept in the settings table, never in Activity. */
const KEY = "welcome_done";

async function isDone(db: Executor): Promise<boolean> {
  const [row] = await db.select().from(setting).where(eq(setting.key, KEY));
  return row?.value === true;
}

export async function hideWelcome(db: Executor): Promise<void> {
  await db
    .insert(setting)
    .values({ key: KEY, value: true })
    .onConflictDoUpdate({ target: setting.key, set: { value: true } });
}

/** Bring a hidden guide back (it closes by itself again once every step is done). */
export async function showWelcome(db: Executor): Promise<void> {
  await db
    .insert(setting)
    .values({ key: KEY, value: false })
    .onConflictDoUpdate({ target: setting.key, set: { value: false } });
}

/** Where the plant lives, "<pot or vessel> · <room>". */
async function placeOf(db: Executor, plantId: string) {
  const home = await plantHome(db, plantId);
  if (!home) return { where: null, scope: null };
  const [row] =
    home.type === "system"
      ? await db
          .select({ name: system.name, room: location.name })
          .from(system)
          .innerJoin(location, eq(location.id, system.locationId))
          .where(eq(system.id, home.id))
      : await db
          .select({ name: vessel.name, room: location.name })
          .from(vessel)
          .innerJoin(location, eq(location.id, vessel.locationId))
          .where(eq(vessel.id, home.id));
  return {
    where: row ? `${row.name} · ${row.room}` : null,
    scope: { type: home.type as "system" | "vessel", id: home.id },
  };
}

export async function getWelcome(db: Executor): Promise<WelcomeView> {
  const [first] = await db
    .select({ id: plant.id, name: plant.name })
    .from(plant)
    .where(eq(plant.status, "alive"))
    .orderBy(asc(plant.createdAt), asc(plant.id))
    .limit(1);
  const [care] = await db.select({ id: maintenance.id }).from(maintenance).limit(1);
  const [device] = await db.select({ id: pushDevice.id }).from(pushDevice).limit(1);
  const [target] = await db
    .select({ id: notifyTarget.id })
    .from(notifyTarget)
    .where(eq(notifyTarget.enabled, true))
    .limit(1);
  const view: WelcomeView = {
    show: !(await isDone(db)),
    first_plant: first ? { id: first.id, name: first.name, ...(await placeOf(db, first.id)) } : null,
    care_logged: !!care,
    reminders_on: !!device || !!target,
  };
  if (view.show && view.first_plant && view.care_logged && view.reminders_on) {
    await hideWelcome(db);
    view.show = false;
  }
  return view;
}
