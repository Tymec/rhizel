import { type PlantPlacement, recordHarvestIds, type TimelineEvent } from "@rhizel/shared";
import { and, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { withVia } from "../activity/query.js";
import { type CareWindow, careEvents, newestFirst, photoEvent } from "../care/timeline.js";
import { clockNow } from "../clock.js";
import { dayIn } from "../costs/occupancy.js";
import { harvestValueMinor, marketPricesBySpecies, priceOn } from "../costs/prices.js";
import { logCosts } from "../costs/scope.js";
import type { Db } from "../db/client.js";
import {
  harvest,
  healthIssue,
  healthScore,
  journalEntry,
  photo,
  placement,
  plant,
  plantStage,
  site,
  system,
  systemLog,
  treatment,
  vessel,
} from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import { timelineUses } from "../gear/uses.js";
import { endedGaps } from "./gaps.js";
import { recoveriesOf } from "./recovery.js";

/**
 * Everything that happened to a plant, newest first, plus the events of every system it lived on
 * while it was there (07 §1a: disease is shared).
 */
export async function plantTimeline(db: Db, plantId: string, tz: string): Promise<TimelineEvent[]> {
  const [p] = await db.select().from(plant).where(eq(plant.id, plantId));
  if (!p) throw new NotFoundError("No such plant");

  const [stages, places, journal, issues, scores, harvests, prices, costs] = await Promise.all([
    db.select().from(plantStage).where(eq(plantStage.plantId, plantId)),
    db
      .select({
        id: placement.id,
        from: placement.validFrom,
        to: placement.validTo,
        siteId: site.id,
        siteKey: site.siteKey,
        systemId: system.id,
        systemName: system.name,
        systemLocation: system.locationId,
        vesselId: vessel.id,
        vesselName: vessel.name,
        vesselLocation: vessel.locationId,
      })
      .from(placement)
      .leftJoin(site, eq(site.id, placement.siteId))
      .leftJoin(system, eq(system.id, site.systemId))
      .leftJoin(vessel, eq(vessel.id, placement.vesselId))
      .where(eq(placement.plantId, plantId)),
    db
      .select()
      .from(journalEntry)
      .where(and(eq(journalEntry.plantId, plantId), isNull(journalEntry.deletedAt))),
    db.select().from(healthIssue).where(eq(healthIssue.plantId, plantId)),
    db.select().from(healthScore).where(eq(healthScore.plantId, plantId)),
    db.select().from(harvest).where(eq(harvest.plantId, plantId)),
    marketPricesBySpecies(db, p.speciesId),
    logCosts(db, tz, { type: "plant", id: plantId }),
  ]);
  const issueIds = issues.map((i) => i.id);
  const journalIds = journal.map((j) => j.id);
  const treatments = issueIds.length
    ? await db.select().from(treatment).where(inArray(treatment.healthIssueId, issueIds))
    : [];

  const owners = [and(eq(photo.ownerType, "plant"), eq(photo.ownerId, plantId))];
  if (journalIds.length) owners.push(and(eq(photo.ownerType, "journal"), inArray(photo.ownerId, journalIds)));
  if (issueIds.length) owners.push(and(eq(photo.ownerType, "health_issue"), inArray(photo.ownerId, issueIds)));
  const photos = await db
    .select()
    .from(photo)
    .where(or(...owners));

  // System events inside each site placement's window.
  const windows = places.filter((x) => x.systemId);
  const logs = windows.length
    ? await db
        .select({
          id: systemLog.id,
          time: systemLog.time,
          kind: systemLog.kind,
          data: systemLog.data,
          systemId: systemLog.systemId,
          systemName: system.name,
        })
        .from(systemLog)
        .innerJoin(system, eq(system.id, systemLog.systemId))
        .where(
          or(
            ...windows.map((w) =>
              and(
                eq(systemLog.systemId, w.systemId!),
                sql`${systemLog.time} >= ${w.from.toISOString()}`,
                w.to ? sql`${systemLog.time} <= ${w.to.toISOString()}` : undefined,
              ),
            ),
          ),
        )
    : [];

  const events: TimelineEvent[] = [];
  const push = (id: string, time: Date, kind: TimelineEvent["kind"], data: Record<string, unknown>) =>
    events.push({ id, time: time.toISOString(), kind, data });

  for (const s of stages) push(`stage:${s.id}`, s.time, "stage", { stage: s.stage });
  const starts = new Set(places.map((x) => x.from.getTime()));
  const gaps = await endedGaps(db, plantId);
  const ends = new Set([...gaps.map((g) => g.from.getTime()), ...(p.endedAt ? [p.endedAt.getTime()] : [])]);
  for (const x of places) {
    const to: PlantPlacement = x.siteId
      ? {
          type: "site",
          site_id: x.siteId,
          site_key: x.siteKey!,
          system_id: x.systemId!,
          system_name: x.systemName!,
          location_id: x.systemLocation!,
          // Areas keep no history: a past move doesn't say which area it was in then.
          area_id: null,
          area_name: null,
          since: x.from.toISOString(),
        }
      : {
          type: "vessel",
          vessel_id: x.vesselId!,
          vessel_name: x.vesselName!,
          location_id: x.vesselLocation!,
          area_id: null,
          area_name: null,
          since: x.from.toISOString(),
        };
    push(`placement:${x.id}`, x.from, "placement", { to });
    // A close with no move in the same instant: taken out (unplaced) or ended.
    const endedHere = x.to && ends.has(x.to.getTime());
    if (x.to && !starts.has(x.to.getTime()) && !endedHere) push(`unplaced:${x.id}`, x.to, "placement", { to: null });
  }
  for (const j of journal) push(`journal:${j.id}`, j.time, "journal", { journal_id: j.id, text: j.text });
  // A graduated seedling points at what was written about its batch; the notes themselves stay there.
  if (p.originBatchId) {
    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(journalEntry)
      .where(and(eq(journalEntry.batchId, p.originBatchId), isNull(journalEntry.deletedAt)));
    if (n) push(`graduated:${p.id}`, p.createdAt, "graduated", { batch_id: p.originBatchId, batch_notes: n });
  }
  for (const i of issues) {
    push(`health_issue:${i.id}`, i.startedAt, "health_issue", {
      issue_id: i.id,
      kind: i.kind,
      name: i.name,
      severity: i.severity,
      note: i.note,
    });
    if (i.resolvedAt)
      push(`health_resolved:${i.id}`, i.resolvedAt, "health_resolved", { issue_id: i.id, name: i.name });
  }
  const treatmentUses = await timelineUses(db, { treatment: treatments.map((tr) => tr.id) });
  for (const tr of treatments)
    push(`treatment:${tr.id}`, tr.time, "treatment", {
      issue_id: tr.healthIssueId,
      what: tr.what,
      note: tr.note,
      uses: treatmentUses.get(tr.id) ?? [],
      cost_minor: costs.treatment.get(tr.id) ?? null,
    });
  for (const s of scores) push(`health_score:${s.id}`, s.time, "health_score", { score: s.score });
  const records = recordHarvestIds(
    harvests.map((h) => ({ id: h.id, time: h.time.toISOString(), fruits_g: h.fruitsG })),
  );
  for (const h of harvests)
    push(`harvest:${h.id}`, h.time, "harvest", {
      harvest_id: h.id,
      count: h.count,
      weight_g: h.weightG,
      fruits_g: h.fruitsG ?? null,
      record: records.has(h.id),
      quality: h.quality,
      note: h.note,
      value_minor: harvestValueMinor(
        { weight_g: h.weightG, count: h.count, value_minor: h.valueMinor },
        priceOn(prices, dayIn(tz, h.time)),
      ).minor,
    });
  events.push(...photos.map(photoEvent));
  if (p.endedAt) push(`ended:${p.id}`, p.endedAt, "ended", { status: p.status, reason: p.endReason });
  for (const [n, g] of gaps.entries()) {
    push(`ended:${p.id}:${n}`, g.from, "ended", { status: g.status, reason: g.reason });
    push(`brought_back:${p.id}:${n}`, g.to, "brought_back", {});
  }
  const now = clockNow();
  for (const r of await recoveriesOf(db, [plantId])) {
    const days = Math.round((r.endsAt.getTime() - r.startedAt.getTime()) / 86_400_000);
    push(`recovery_start:${r.id}`, r.startedAt, "recovery_start", { reason: r.reason, days });
    const end = r.endedAt ?? r.endsAt;
    if (end <= now) push(`recovery_end:${r.id}`, end, "recovery_end", { reason: r.reason, early: r.endedAt !== null });
  }
  for (const l of logs)
    push(`system_log:${l.id}`, l.time, "system_log", {
      system_id: l.systemId,
      system_name: l.systemName,
      kind: l.kind,
      data: l.data,
    });

  // Care of the plant itself, and of each system or vessel while it lived there (the reservoir is shared).
  const careWindows: CareWindow[] = [{ type: "plant", id: plantId }];
  for (const x of places) {
    if (x.systemId) careWindows.push({ type: "system", id: x.systemId, from: x.from, to: x.to, name: x.systemName! });
    else if (x.vesselId)
      careWindows.push({ type: "vessel", id: x.vesselId, from: x.from, to: x.to, name: x.vesselName! });
  }
  events.push(...(await careEvents(db, careWindows, costs.maintenance)));

  return withVia(db, events.sort(newestFirst));
}
