import type { NodeListItem } from "@rhizel/shared";
import { binding } from "../src/db/schema.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { potNode } from "./nodeHelpers.js";

let t: TestApp;
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
});
afterAll(() => t?.close());

describe("node list", () => {
  it("a pot node carries the kind of pot it sits on; the system keeps its two fields", async () => {
    const soil = await potNode(t, { potType: "soil_pot" });
    const kratky = await potNode(t, { potType: "kratky" });
    const list = (await h.ok("GET", "/api/nodes")) as NodeListItem[];
    expect(list.find((n) => n.id === soil.nodeId)).toMatchObject({ pot_type: "soil_pot" });
    const k = list.find((n) => n.id === kratky.nodeId)!;
    expect(k.pot_type).toBe("kratky");
    expect(Object.keys(k.system ?? {}).sort()).toEqual(["id", "name"]);
  });

  it("a pot node that also reads another system shows its own pot, whichever id sorts first", async () => {
    for (let i = 0; i < 2; i++) {
      const p = await potNode(t, { potType: "soil_pot" });
      // One tote sorting before the pot's id and one after: the pot wins either way.
      let tote = await h.tote(await h.room());
      while (i === 0 ? tote.id > p.systemId : tote.id < p.systemId) tote = await h.tote(await h.room());
      await t.db
        .insert(binding)
        .values({ nodeId: p.nodeId, entityId: "air_temp", targetType: "system", targetId: tote.id, role: "air_temp" });
      const list = (await h.ok("GET", "/api/nodes")) as NodeListItem[];
      expect(list.find((n) => n.id === p.nodeId)).toMatchObject({
        pot_type: "soil_pot",
        system: { id: p.systemId },
      });
    }
  });
});
