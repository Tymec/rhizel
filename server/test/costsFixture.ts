import { parseLocalTime } from "@rhizel/shared";
import {
  energyPrice,
  equipment,
  equipmentServes,
  harvest,
  healthIssue,
  maintenance,
  marketPrice,
  placement,
  plant,
  product,
  productContainer,
  productUse,
  purchase,
  purchaseLine,
  purchaseShare,
  seedBatch,
  seedPacket,
  setting,
  treatment,
} from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import type { TestApp } from "./helpers.js";

/**
 * The mockups' month (Warsaw, 1-26 Nov 2026), built so the design's figures come out:
 * spent 441,76 = bought 397,37 + electricity 44,39; value grown 19,80; Basil 2 cost 16,33, gave back 7,20.
 *
 * - Grow tent: tote A (Basil 1-4, from one batch), tote B (Basil 5), a seed tray. LED 45 W x 16 h serves both totes;
 *   a grow bar 52 W x 16 h serves nothing (room overhead). 1,10 zł/kWh from 1 Oct; both in use from 1 Nov.
 * - Living room: three pots, one Monstera each (a species with no market price).
 * - Basil packet 10,99 zł (bought in September, 30 seeds), 6 sown on 6 Oct; Basil 1-4 graduated on 20 Oct.
 * - November: shelf 251,39 (Part A, Part B 5 l at 89,00; pH Down 1 l 39,00; Cal-Mag 1 l 34,39), packets 32,97,
 *   pots x3 54,00 for the Monsteras, net cups 48,00 for tote A, reflective film 11,01 for the grow tent.
 * - Reservoir change on tote A on the 10th: 40 ml A, 40 ml B, 0,7 ml pH Down = 1,4513 zł; a 190 ml Part A
 *   top-up on the 20th; a Cal-Mag treatment of 10 ml on Basil 4.
 * - Harvests at 120 zł/kg: Basil 2 60 g (7,20), Basil 1 105 g (12,60).
 */
export const TZ = "Europe/Warsaw";
export const TODAY = "2026-11-26";
export const NOW = new Date("2026-11-26T19:00:00Z");
export const at = (local: string) => parseLocalTime(local, TZ)!;

export type Fixture = Awaited<ReturnType<typeof buildFixture>>;

export async function buildFixture(t: TestApp) {
  const { db } = t;
  const { room, tote, pot, vessel } = careApi(() => t);
  await db.insert(setting).values([
    { key: "timezone", value: TZ },
    { key: "currency", value: "PLN" },
  ]);
  const grow = await room("Grow tent");
  const living = await room("Living room");
  const toteA = await tote(grow, { name: "Tote A" });
  const toteB = await tote(grow, { name: "Tote B" });
  const tray = await vessel(grow, { name: "Seed tray" });

  const line = async (
    boughtOn: string,
    lines: (Partial<typeof purchaseLine.$inferInsert> & { what: string; amountMinor: number })[],
  ) => {
    const [p] = await db.insert(purchase).values({ boughtOn }).returning();
    const out: string[] = [];
    for (const [i, l] of lines.entries()) {
      const [row] = await db
        .insert(purchaseLine)
        .values({ purchaseId: p!.id, position: i, ...l })
        .returning();
      out.push(row!.id);
    }
    return out;
  };

  // Seeds: a 30-seed packet (24 left, 6 sown), bought in September.
  const [basilPacket] = await db
    .insert(seedPacket)
    .values({ speciesId: "capsicum-annuum", countKind: "exact", count: 24 })
    .returning();
  await line("2026-09-20", [{ what: "Basil seeds", amountMinor: 1099, linkType: "packet", linkId: basilPacket!.id }]);
  const [batch] = await db
    .insert(seedBatch)
    .values({
      vesselId: tray.id,
      speciesId: "capsicum-annuum",
      sownAt: "2026-10-06",
      sownCount: 6,
      packetId: basilPacket!.id,
      packetTaken: 6,
      status: "done",
      doneAt: at("2026-10-20T09:00"),
    })
    .returning();

  const addPlant = async (
    name: string,
    where: { siteId?: string } | null,
    extra: Partial<typeof plant.$inferInsert> = {},
  ) => {
    const [p] = await db
      .insert(plant)
      .values({ name, speciesId: "capsicum-annuum", origin: "bought", acquiredAt: "2026-10-20", ...extra })
      .returning();
    if (where?.siteId)
      await db.insert(placement).values({ plantId: p!.id, siteId: where.siteId, validFrom: at("2026-10-20T09:00") });
    return p!.id;
  };
  const basil: string[] = [];
  for (let i = 0; i < 4; i++)
    basil.push(
      await addPlant(`Basil ${i + 1}`, { siteId: toteA.sites[i]!.id }, { origin: "seed", originBatchId: batch!.id }),
    );
  basil.push(await addPlant("Basil 5", { siteId: toteB.sites[0]!.id }));
  const monstera: string[] = [];
  for (let i = 0; i < 3; i++) {
    const p = await pot(living, { name: `Pot ${i + 1}` });
    monstera.push(
      await addPlant(
        `Monstera ${i + 1}`,
        { siteId: p.sites[0]!.id },
        { speciesId: "monstera-deliciosa", acquiredAt: "2026-09-01" },
      ),
    );
  }
  const lonely = await addPlant("Cactus", null, { speciesId: "monstera-deliciosa", acquiredAt: "2026-11-01" });

  await db.insert(energyPrice).values({ fromOn: "2026-10-01", perKwh: 1.1 });
  await db.insert(marketPrice).values({ speciesId: "capsicum-annuum", fromOn: "2026-10-01", perKg: 120 });
  const [led] = await db
    .insert(equipment)
    .values({ locationId: grow, kind: "light", name: "LED", inUseSince: "2026-11-01", watts: 45, hoursPerDay: 16 })
    .returning();
  await db.insert(equipmentServes).values([
    { equipmentId: led!.id, targetType: "system", targetId: toteA.id },
    { equipmentId: led!.id, targetType: "system", targetId: toteB.id },
  ]);
  const [bar] = await db
    .insert(equipment)
    .values({ locationId: grow, kind: "light", name: "Grow bar", inUseSince: "2026-11-01", watts: 52, hoursPerDay: 16 })
    .returning();

  // November's shelf.
  const products: Record<string, string> = {};
  for (const name of ["Part A", "Part B", "pH Down", "Cal-Mag"]) {
    const [p] = await db.insert(product).values({ name, productRole: "nutrient", unit: "l" }).returning();
    products[name] = p!.id;
  }
  const shelf = await line("2026-11-02", [
    { what: "Part A 5 l", amountMinor: 8900, linkType: "product", linkId: products["Part A"] },
    { what: "Part B 5 l", amountMinor: 8900, linkType: "product", linkId: products["Part B"] },
    { what: "pH Down 1 l", amountMinor: 3900, linkType: "product", linkId: products["pH Down"] },
    { what: "Cal-Mag 1 l", amountMinor: 3439, linkType: "product", linkId: products["Cal-Mag"] },
  ]);
  const containers: Record<string, string> = {};
  for (const [i, [name, size]] of (
    [
      ["Part A", 5],
      ["Part B", 5],
      ["pH Down", 1],
      ["Cal-Mag", 1],
    ] as const
  ).entries()) {
    const [c] = await db
      .insert(productContainer)
      .values({ productId: products[name]!, size, openedOn: "2026-11-02", purchaseLineId: shelf[i]! })
      .returning();
    containers[name] = c!.id;
  }

  // Packets bought this month, not sown yet.
  for (const [what, amountMinor] of [
    ["Tomato seeds", 1099],
    ["Pepper seeds", 2198],
  ] as const) {
    const [pk] = await db
      .insert(seedPacket)
      .values({ speciesId: "solanum-lycopersicum", countKind: "approx", count: 20 })
      .returning();
    await line("2026-11-03", [{ what, amountMinor, linkType: "packet", linkId: pk!.id }]);
  }

  // Shares.
  const [pots] = await line("2026-11-04", [{ what: "Pots", amountMinor: 5400, quantity: 3, splitMode: "even" }]);
  await db
    .insert(purchaseShare)
    .values(monstera.map((id) => ({ lineId: pots!, targetType: "plant", targetId: id, shareMinor: 1800 })));
  const [cups] = await line("2026-11-05", [{ what: "Net cups", amountMinor: 4800, splitMode: "even" }]);
  await db.insert(purchaseShare).values({ lineId: cups!, targetType: "system", targetId: toteA.id, shareMinor: 4800 });
  const [film] = await line("2026-11-06", [{ what: "Reflective film", amountMinor: 1101, splitMode: "even" }]);
  await db.insert(purchaseShare).values({ lineId: film!, targetType: "room", targetId: grow, shareMinor: 1101 });

  // Uses.
  const use = (name: string, amount: number, time: Date, target: { type: string; id: string }, extra = {}) =>
    db
      .insert(productUse)
      .values({
        productId: products[name]!,
        containerId: containers[name]!,
        amount,
        time,
        targetType: target.type,
        targetId: target.id,
        context: "care",
        ...extra,
      })
      .returning();
  const resAt = at("2026-11-10T10:00");
  const [reservoir] = await db
    .insert(maintenance)
    .values({ scopeType: "system", scopeId: toteA.id, kind: "reservoir_change", time: resAt })
    .returning();
  const onToteA = { type: "system", id: toteA.id };
  await use("Part A", 40, resAt, onToteA, { maintenanceId: reservoir!.id });
  await use("Part B", 40, resAt, onToteA, { maintenanceId: reservoir!.id });
  await use("pH Down", 0.7, resAt, onToteA, { maintenanceId: reservoir!.id });
  // A reservoir change with no priced uses.
  const [plainLog] = await db
    .insert(maintenance)
    .values({ scopeType: "system", scopeId: toteA.id, kind: "top_up", time: at("2026-11-12T10:00") })
    .returning();
  await use("Part A", 190, at("2026-11-20T10:00"), onToteA);

  const [issue] = await db
    .insert(healthIssue)
    .values({
      plantId: basil[3]!,
      kind: "deficiency",
      name: "Pale leaves",
      severity: "low",
      startedAt: at("2026-11-11T10:00"),
    })
    .returning();
  const [treat] = await db
    .insert(treatment)
    .values({ healthIssueId: issue!.id, time: at("2026-11-12T10:00"), what: "Cal-Mag" })
    .returning();
  await use(
    "Cal-Mag",
    10,
    at("2026-11-12T10:00"),
    { type: "plant", id: basil[3]! },
    { treatmentId: treat!.id, context: "treatment" },
  );

  const [h2] = await db
    .insert(harvest)
    .values({ plantId: basil[1]!, time: at("2026-11-22T10:00"), weightG: 60 })
    .returning();
  await db.insert(harvest).values({ plantId: basil[0]!, time: at("2026-11-23T10:00"), weightG: 105 });

  return {
    grow,
    living,
    toteA,
    toteB,
    tray,
    batch: batch!.id,
    basil,
    monstera,
    lonely,
    led: led!.id,
    bar: bar!.id,
    reservoir: reservoir!.id,
    plainLog: plainLog!.id,
    treatment: treat!.id,
    issue: issue!.id,
    harvest2: h2!.id,
  };
}
