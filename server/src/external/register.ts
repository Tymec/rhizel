import { eq } from "drizzle-orm";
import { extDevice, extMapping } from "../db/schema.js";
import { registerDeviceSoil } from "../env/soilHooks.js";
import { registerEnvTargetHook } from "../env/targetHooks.js";
import { registerPlugHook } from "../gear/plugHooks.js";
import { registerScopeInfo } from "../rules/alerts.js";
import { plugsFor, wattsReadingOn } from "./energy.js";
import { countDeviceValues, latestEnvManyAny, removeDeviceValues } from "./read.js";
import { deviceSoilSource } from "./soil.js";

/**
 * Hooks this module into code it must stay out of the imports of (06 WS-DET-10): deleting a place or a piece of
 * equipment deletes its device values, an `external` alert shows under its device's name, equipment shows its
 * plug and a heater its device probe, and care reads a soil pot's device soil moisture. Idempotent.
 */
export function registerExternal(): void {
  registerDeviceSoil(deviceSoilSource);
  registerEnvTargetHook("external", { count: countDeviceValues, remove: removeDeviceValues });
  registerPlugHook({
    plugs: plugsFor,
    wattsOn: wattsReadingOn,
    probes: (db, ids, now) => latestEnvManyAny(db, "equipment", ids, "probe_c", now),
  });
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
