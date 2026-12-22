import type { TrayHeat } from "@rhizel/shared";
import type { careApi } from "./careHelpers.js";

/** Heaters and heat calls over the API. */
export function heatApi(c: ReturnType<typeof careApi>) {
  const heater = async (location_id: string, serves: { type: string; id: string }[], extra: object = {}) =>
    (await c.ok(
      "POST",
      "/api/equipment",
      {
        location_id,
        kind: "heater",
        name: `Mat ${Math.random().toString(36).slice(2, 8)}`,
        watts: 20,
        serves,
        ...extra,
      },
      201,
    )) as { id: string; name: string };
  const tray = (id: string) => ({ type: "vessel" as const, id });
  const warms = (id: string, places: { type: string; id: string }[], status = 200) =>
    c.ok("PUT", `/api/equipment/${id}/warms`, { places }, status);
  const heatOf = (vesselId: string) => c.ok("GET", `/api/vessels/${vesselId}/heat`) as Promise<TrayHeat>;
  const putOn = (vesselId: string, equipment_id: string, also?: boolean) =>
    c.ok("POST", `/api/vessels/${vesselId}/heat`, { equipment_id, also }) as Promise<TrayHeat>;
  const takeOff = (vesselId: string) => c.ok("DELETE", `/api/vessels/${vesselId}/heat`) as Promise<TrayHeat>;
  return { heater, tray, warms, heatOf, putOn, takeOff };
}
