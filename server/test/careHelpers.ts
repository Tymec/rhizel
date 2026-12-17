import { expect } from "vitest";
import type { TestApp } from "./helpers.js";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
// The plain shape of an inject response, so the helper's type can be named.
type Res = {
  statusCode: number;
  body: string;
  headers: Record<string, string | string[] | number | undefined>;
  json: () => any;
  rawPayload: Buffer;
};

/** Request helpers bound to one test app. */
export function careApi(t: () => TestApp) {
  const api = (method: Method, url: string, payload?: unknown): Promise<Res> =>
    t().app.inject({
      method,
      url,
      headers: { cookie: t().cookie },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const ok = async (method: Method, url: string, payload?: unknown, status = 200) => {
    const res = await api(method, url, payload);
    expect(res.statusCode, res.body).toBe(status);
    return status === 204 ? undefined : res.json();
  };
  const room = async (name = `Room ${Math.random().toString(36).slice(2, 7)}`) =>
    (await ok("POST", "/api/locations", { name }, 201)).id as string;
  const tote = async (location_id: string, extra: object = {}) =>
    ok(
      "POST",
      "/api/systems",
      {
        location_id,
        type: "dwc",
        name: "Tote",
        container: { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 18 },
        layout: { type: "grid", rows: 2, cols: 3, pitch_mm: 125, pot_mm: 50, margin_mm: 20 },
        ...extra,
      },
      201,
    ) as Promise<{ id: string; sites: { id: string; site_key: string }[]; status: string }>;
  const pot = async (location_id: string, extra: object = {}) =>
    ok(
      "POST",
      "/api/systems",
      {
        location_id,
        type: "soil_pot",
        name: "Pot",
        container: { shape: "round", dims_mm: { top_d: 200, h: 200 }, volume_l: 5 },
        layout: { type: "single" },
        ...extra,
      },
      201,
    ) as Promise<{ id: string; sites: { id: string }[] }>;
  const plant = async (target: { type: "site" | "vessel"; id: string } | null, extra: object = {}) =>
    ok(
      "POST",
      "/api/plants",
      {
        name: "Pepper",
        species_id: "capsicum-annuum",
        origin: "bought",
        stage: "fruiting",
        acquired_at: "2026-05-01",
        target,
        ...extra,
      },
      201,
    ) as Promise<{ id: string }>;
  const vessel = async (location_id: string, extra: object = {}) =>
    (await ok(
      "POST",
      "/api/vessels",
      { location_id, name: "Tray", kind: "cube_tray", medium: "rockwool", ...extra },
      201,
    )) as { id: string };
  /** A hand tool (a pen, a meter): equipment of kind `tool`, which draws no power. */
  const tool = async (location_id?: string, extra: object = {}) =>
    (await ok(
      "POST",
      "/api/equipment",
      { location_id: location_id ?? (await room()), kind: "tool", name: "pH pen", power: "none", ...extra },
      201,
    )) as { id: string; name: string };
  /** Care waits while nothing grows in a system or vessel: these put a plant in (a system's last site). */
  const growing = {
    tote: async (location_id: string, extra: object = {}) => {
      const s = await tote(location_id, extra);
      await plant({ type: "site", id: s.sites.at(-1)!.id }, { name: "Filler" });
      return s;
    },
    pot: async (location_id: string, extra: object = {}) => {
      const s = await pot(location_id, extra);
      await plant({ type: "site", id: s.sites.at(-1)!.id }, { name: "Filler" });
      return s;
    },
    vessel: async (location_id: string, extra: object = {}) => {
      const v = await vessel(location_id, extra);
      const filler = await plant({ type: "vessel", id: v.id }, { name: "Filler", stage: "seedling" });
      return { ...v, filler: filler.id };
    },
  };
  return { api, ok, room, tote, pot, plant, vessel, tool, growing };
}
