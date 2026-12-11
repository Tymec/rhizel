import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { dayCost, lampOn, split, today, yesterday } from "./reachHelpers.js";

/**
 * Every change that moves what a device reaches (MZ areas design, "When periods re-sync"): a lamp set up on day D-3
 * on an area or a pick; the change happens today. Yesterday's cost must stay as it was, today's split must follow.
 * Call sites: system create/patch/retire, vessel create/patch (area, room, archive), bulk move, area delete, rack
 * move, equipment create/patch/retire/restore, plant move.
 */
let t: TestApp;
const { ok, room, tote, vessel, plant } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

type Ctx = {
  r: string;
  shelf: string;
  sys: string;
  tray: string;
  lamp: string;
  other: string;
  extra: Record<string, string>;
};
type Case = {
  /** What else stands where before the lamp is set up (default: a tote and a tray on the shelf). */
  setup?: (c: Ctx) => Promise<void>;
  /** The lamp's stored scope (default: the shelf). */
  picks?: (c: Ctx) => { type: string; id: string }[];
  act: (c: Ctx) => Promise<void>;
  /** Today's cost after the change, by first landing. */
  today: (c: Ctx) => Record<string, number>;
};

const sys = (c: Ctx) => `system:${c.sys}`;
const tray = (c: Ctx) => `vessel:${c.tray}`;

const CASES: Record<string, Case> = {
  "system created in the area": {
    act: async (c) => {
      c.extra.s2 = (await tote(c.r, { area_id: c.shelf })).id;
    },
    today: (c) => split([sys(c), tray(c), `system:${c.extra.s2}`]),
  },
  "system area change (out)": {
    act: async (c) => void (await ok("PATCH", `/api/systems/${c.sys}`, { area_id: null })),
    today: (c) => split([tray(c)]),
  },
  "system room change": {
    act: async (c) => void (await ok("PATCH", `/api/systems/${c.sys}`, { location_id: c.other })),
    today: (c) => split([tray(c)]),
  },
  "system retired": {
    act: async (c) => void (await ok("POST", `/api/systems/${c.sys}/retire`)),
    today: (c) => split([tray(c)]),
  },
  "vessel created in the area": {
    act: async (c) => {
      c.extra.v2 = (await vessel(c.r, { area_id: c.shelf })).id;
    },
    today: (c) => split([sys(c), tray(c), `vessel:${c.extra.v2}`]),
  },
  "vessel area change (in)": {
    setup: async (c) => {
      c.extra.v2 = (await vessel(c.r)).id;
    },
    act: async (c) => void (await ok("PATCH", `/api/vessels/${c.extra.v2}`, { area_id: c.shelf })),
    today: (c) => split([sys(c), tray(c), `vessel:${c.extra.v2}`]),
  },
  "vessel room change": {
    act: async (c) => void (await ok("PATCH", `/api/vessels/${c.tray}`, { location_id: c.other })),
    today: (c) => split([sys(c)]),
  },
  "vessel archived": {
    act: async (c) => void (await ok("PATCH", `/api/vessels/${c.tray}`, { status: "archived" })),
    today: (c) => split([sys(c)]),
  },
  "vessel archived yesterday, un-archived today": {
    setup: async (c) => {
      c.extra.v2 = (await vessel(c.r, { area_id: c.shelf })).id;
    },
    act: async (c) => void (await ok("PATCH", `/api/vessels/${c.extra.v2}`, { status: "active" })),
    today: (c) => split([sys(c), tray(c), `vessel:${c.extra.v2}`]),
  },
  "bulk move out": {
    act: async (c) =>
      void (await ok("POST", "/api/areas/move", {
        area_id: null,
        items: [
          { type: "system", id: c.sys },
          { type: "vessel", id: c.tray },
        ],
      })),
    today: (c) => ({ [`room:${c.r}`]: 40 }),
  },
  "bulk move in": {
    setup: async (c) => {
      c.extra.v2 = (await vessel(c.r)).id;
    },
    act: async (c) =>
      void (await ok("POST", "/api/areas/move", { area_id: c.shelf, items: [{ type: "vessel", id: c.extra.v2 }] })),
    today: (c) => split([sys(c), tray(c), `vessel:${c.extra.v2}`]),
  },
  "area deleted (scope becomes picks, same split)": {
    act: async (c) => void (await ok("DELETE", `/api/areas/${c.shelf}`, undefined, 204)),
    today: (c) => split([sys(c), tray(c)]),
  },
  "rack moved rooms": {
    setup: async (c) => {
      const rack = await ok("POST", "/api/racks", { location_id: c.r, name: "Rack" }, 201);
      c.extra.rack = rack.id;
      await ok("PATCH", `/api/systems/${c.sys}`, { rack_id: rack.id });
    },
    act: async (c) => void (await ok("PATCH", `/api/racks/${c.extra.rack}`, { location_id: c.other })),
    today: (c) => split([tray(c)]),
  },
  "equipment scope changed": {
    act: async (c) =>
      void (await ok("PATCH", `/api/equipment/${c.lamp}`, { serves: [{ type: "vessel", id: c.tray }] })),
    today: (c) => split([tray(c)]),
  },
  "equipment set to the whole room": {
    act: async (c) => void (await ok("PATCH", `/api/equipment/${c.lamp}`, { whole_room: true })),
    today: (c) => ({ [`room:${c.r}`]: 40 }),
  },
  "equipment moved rooms": {
    act: async (c) => void (await ok("PATCH", `/api/equipment/${c.lamp}`, { location_id: c.other })),
    today: (c) => ({ [`room:${c.other}`]: 40 }),
  },
  "equipment retired": {
    act: async (c) => void (await ok("POST", `/api/equipment/${c.lamp}/retire`)),
    today: () => ({}),
  },
  "equipment retired and restored": {
    act: async (c) => {
      await ok("POST", `/api/equipment/${c.lamp}/retire`);
      await ok("POST", `/api/equipment/${c.lamp}/restore`);
    },
    today: (c) => split([sys(c), tray(c)]),
  },
  "plant moved to another room": {
    setup: async (c) => {
      c.extra.plant = (await plant({ type: "vessel", id: c.tray })).id;
    },
    picks: (c) => [{ type: "plant", id: c.extra.plant! }],
    act: async (c) => {
      const there = await vessel(c.other);
      await ok("POST", `/api/plants/${c.extra.plant}/move`, { target: { type: "vessel", id: there.id } });
    },
    today: (c) => ({ [`room:${c.r}`]: 40 }),
  },
  "vessel with a picked plant moved rooms": {
    setup: async (c) => {
      c.extra.plant = (await plant({ type: "vessel", id: c.tray })).id;
    },
    picks: (c) => [{ type: "plant", id: c.extra.plant! }],
    act: async (c) => void (await ok("PATCH", `/api/vessels/${c.tray}`, { location_id: c.other })),
    today: (c) => ({ [`room:${c.r}`]: 40 }),
  },
  "rack with a picked plant moved rooms": {
    setup: async (c) => {
      const rack = await ok("POST", "/api/racks", { location_id: c.r, name: "Rack" }, 201);
      c.extra.rack = rack.id;
      await ok("PATCH", `/api/systems/${c.sys}`, { rack_id: rack.id });
      const s = (await ok("GET", `/api/systems/${c.sys}`)) as { sites: { id: string }[] };
      c.extra.plant = (await plant({ type: "site", id: s.sites[0]!.id })).id;
    },
    picks: (c) => [{ type: "plant", id: c.extra.plant! }],
    act: async (c) => void (await ok("PATCH", `/api/racks/${c.extra.rack}`, { location_id: c.other })),
    today: (c) => ({ [`room:${c.r}`]: 40 }),
  },
};

describe("reach changes keep past costs", () => {
  for (const [name, k] of Object.entries(CASES)) {
    it(name, async () => {
      const r = await room();
      const shelf = (await ok("POST", "/api/areas", { location_id: r, name: "Shelf" }, 201)).id as string;
      const c: Ctx = {
        r,
        shelf,
        sys: (await tote(r, { area_id: shelf })).id,
        tray: (await vessel(r, { area_id: shelf })).id,
        lamp: "",
        other: await room(),
        extra: {},
      };
      await k.setup?.(c);
      if (name.startsWith("vessel archived yesterday"))
        await ok("PATCH", `/api/vessels/${c.extra.v2}`, { status: "archived" });
      c.lamp = await lampOn(t, r, k.picks?.(c) ?? [{ type: "area", id: shelf }]);
      const before = await dayCost(t, c.lamp, yesterday());
      expect(Object.keys(before).length).toBeGreaterThan(0);
      await k.act(c);
      expect(await dayCost(t, c.lamp, yesterday())).toEqual(before);
      expect(await dayCost(t, c.lamp, today())).toEqual(k.today(c));
    });
  }
});
