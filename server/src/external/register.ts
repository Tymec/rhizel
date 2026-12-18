import { eq } from "drizzle-orm";
import { extDevice, extMapping } from "../db/schema.js";
import { registerEnvTargetHook } from "../env/targetHooks.js";
import { registerScopeInfo } from "../rules/alerts.js";
import { countDeviceValues, removeDeviceValues } from "./read.js";

/**
 * Hooks this module into code it must stay out of the imports of (06 WS-DET-10): deleting a place or a piece of
 * equipment deletes its device values, and an `external` alert shows under its device's name. Idempotent.
 */
export function registerExternal(): void {
  registerEnvTargetHook("external", { count: countDeviceValues, remove: removeDeviceValues });
  registerScopeInfo("external", async (db, id) => {
    const [r] = await db
      .select({ name: extDevice.name, targetType: extMapping.targetType, targetId: extMapping.targetId })
      .from(extMapping)
      .innerJoin(extDevice, eq(extDevice.id, extMapping.deviceId))
      .where(eq(extMapping.id, id));
    const system = r?.targetType === "system" && r.targetId ? r.targetId : null;
    return {
      name: r?.name ?? "A sensor",
      systemIds: system ? [system] : [],
      ownerSystemId: system,
      test: false,
    };
  });
}
