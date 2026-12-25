import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import {
  type CallToolResult,
  ElicitResultSchema,
  type ServerNotification,
  type ServerRequest,
} from "@modelcontextprotocol/sdk/types.js";
import {
  ACTIVITY_REASON_MAX,
  AREA_MESSAGES,
  BringBackSchema,
  type CareScope,
  END_STATUSES,
  type EquipmentDeleteCounts,
  measuredText,
  PlacementTargetSchema,
  type UndoLine,
  type UndoPreview,
} from "@rhizel/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { inGroup } from "../../activity/context.js";
import { previewUndo, undoChange } from "../../activity/undo.js";
import { assertScope, deleteMaintenance, deleteReading } from "../../care/logs.js";
import { recheckReadings, reopenTaskFor } from "../../care/tasks.js";
import { moneyFormatter } from "../../costs/money.js";
import { deleteEnergyPrice, deleteMarketPrice } from "../../costs/prices.js";
import { deletePurchase, getPurchase, priceOf } from "../../costs/purchases.js";
import type { Executor } from "../../db/client.js";
import {
  area,
  energyPrice,
  equipment,
  harvest,
  healthIssue,
  healthScore,
  journalEntry,
  location,
  maintenance,
  manualReading,
  marketPrice,
  plant,
  product,
  productUse,
  seedPacket,
  species,
  system,
  treatment,
  wish,
} from "../../db/schema.js";
import { countEnvReadings, deleteEnvReading, describeEnvReading } from "../../env/readings.js";
import { ConflictError, NotFoundError } from "../../errors.js";
import { deleteCountsOf, deleteEquipment, retireEquipment } from "../../gear/equipment.js";
import { deleteProduct, useViews } from "../../gear/products.js";
import { areaMembers } from "../../gear/reach.js";
import { deleteUse } from "../../gear/uses.js";
import { announceUndone, deleteGuide, getGuide } from "../../guides/service.js";
import { deleteTemplate, listTemplates } from "../../nodes/templates.js";
import { deleteArea, pickersOf } from "../../places/areas.js";
import { deleteLocation } from "../../places/rooms.js";
import { retireSystem } from "../../places/service.js";
import { bringBackPlant } from "../../plants/bringBack.js";
import {
  deleteHarvest,
  deleteHealthScore,
  deleteJournal,
  deleteTreatment,
  noteOwner,
  noteTarget,
  restoreJournal,
} from "../../plants/logs.js";
import { endPlant } from "../../plants/service.js";
import { canUngraduate, ungraduate } from "../../propagation/batches.js";
import { deletePacket } from "../../propagation/packets.js";
import { timezoneFor } from "../../settings/service.js";
import { wishLabel } from "../../wishes/got.js";
import { deleteWish } from "../../wishes/service.js";
import type { McpDeps } from "../server.js";
import { ELICIT_TIMEOUT_MS } from "./leakTest.js";
import { refuse, resolveAt, run } from "./result.js";

/** Tools that delete or can't be undone: the server asks the grower itself and acts only on their yes. */
const CONFIRMED = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;
const NOTE =
  " The grower is asked to confirm in a form from Rhizel; you can't confirm for them. Clients without forms can't do this: the grower does it in the app.";
export const NO_FORMS = "This client can't show the grower a confirmation form, so this can only be done in the app.";
export const NOT_CONFIRMED = "Not done: the grower didn't confirm.";

export type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;

/** Asks the grower a yes/no question through the client. True only on an explicit yes. */
export async function confirmWithGrower(
  server: McpServer,
  extra: Extra,
  message: string,
): Promise<boolean | "no_forms"> {
  if (!server.server.getClientCapabilities()?.elicitation) return "no_forms";
  const answer = await extra.sendRequest(
    {
      method: "elicitation/create",
      params: {
        message,
        requestedSchema: {
          type: "object",
          properties: { confirm: { type: "boolean", title: "Yes, do it", description: message } },
          required: ["confirm"],
        },
      },
    },
    ElicitResultSchema,
    { timeout: ELICIT_TIMEOUT_MS },
  );
  return answer.action === "accept" && (answer.content as { confirm?: unknown } | undefined)?.confirm === true;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** " Its 3 readings go too." for a delete question; empty without readings. */
/** " Its 1 reminder, 2 open tasks and 3 log entries go too." for what deleting equipment takes with it. */
function equipmentGoes(n: EquipmentDeleteCounts): string {
  const plural = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const parts = [
    n.rules > 0 && plural(n.rules, "reminder", "reminders"),
    n.open_tasks > 0 && plural(n.open_tasks, "open task", "open tasks"),
    n.logs > 0 && plural(n.logs, "log entry", "log entries"),
    n.readings > 0 && plural(n.readings, "reading", "readings"),
    n.photos > 0 && plural(n.photos, "photo", "photos"),
    n.stills > 0 && plural(n.stills, "timelapse picture", "timelapse pictures"),
  ].filter((p): p is string => !!p);
  if (!parts.length) return "";
  const list = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  const single = parts.length === 1 && list.startsWith("1 ");
  return ` Its ${list} ${single ? "goes" : "go"} too.`;
}

const readingsGo = (n: number) => (n === 0 ? "" : ` Its ${n} ${n === 1 ? "reading goes" : "readings go"} too.`);

const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

/** The question for an undo: what changes back, what stays, and what can't be undone and why. */
function undoQuestion(p: UndoPreview): string {
  const line = (l: UndoLine) => `- ${sentence(l.text)}${l.detail ? ` ${sentence(l.detail)}` : ""}`;
  const blocked = p.parts.flatMap((x) => {
    if (!x.blocked) return [];
    const why = [x.blocked.why, x.blocked.next].filter(Boolean).join(" ");
    // Most reasons name the plant themselves.
    return [`- ${x.target && !why.includes(x.target.label) ? `${x.target.label}: ` : ""}${why}`];
  });
  const list = (title: string, lines: string[]) => (lines.length ? [title, ...lines] : []);
  return [
    p.can === 1 ? "Undo this change?" : `Undo ${p.can} changes?`,
    ...list("What will change:", p.changes.map(line)),
    ...list("What stays:", p.stays.map(line)),
    ...list("Can't be undone:", blocked),
  ].join("\n");
}

export function registerConfirmedTools(server: McpServer, { db, config, bus }: McpDeps): void {
  /** " and its price (89,00 zł)" when the thing has a price that goes with it. */
  const withPrice = async (type: "packet" | "equipment", id: string) => {
    const price = await priceOf(db, { type, id });
    return price ? ` and its price (${(await moneyFormatter(db, config))(price.amount_minor)})` : "";
  };

  const day = async (d: Date) => {
    const tz = await timezoneFor(db, config);
    const [, m, dd] = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d).split("-");
    return `${Number(dd)} ${MONTHS[Number(m) - 1]}`;
  };
  const plantName = async (tx: Executor, id: string) => {
    const [p] = await tx.select({ name: plant.name }).from(plant).where(eq(plant.id, id));
    if (!p) throw new NotFoundError("No such plant");
    return p.name;
  };
  /** Describe, ask, then act. `describe` throws NotFound before anything is asked. */
  const guarded =
    <A>(describe: (a: A) => Promise<string>, act: (a: A) => Promise<unknown>) =>
    (args: A, extra: Extra): Promise<CallToolResult> =>
      run(async () => {
        const message = await describe(args);
        const ok = await confirmWithGrower(server, extra, message);
        if (ok === "no_forms") return refuse(NO_FORMS);
        if (!ok) return refuse(NOT_CONFIRMED);
        return (await act(args)) ?? { done: true };
      });
  server.registerTool(
    "delete_guide",
    {
      title: "Delete care guide",
      description: `Delete a care guide and the photos taken for it.${NOTE}`,
      inputSchema: { guide_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ guide_id }: { guide_id: string }) => {
        const g = await getGuide(db, guide_id);
        return `Delete the care guide "${g.title}" and the photos taken for it?`;
      },
      ({ guide_id }) => deleteGuide(db, bus, config.photoDir, guide_id),
    ),
  );
  server.registerTool(
    "delete_care_log",
    {
      title: "Delete care log",
      description: `Delete a care log entry (an id from history, "maintenance:<id>"). A task it completed opens again.${NOTE}`,
      inputSchema: { id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ id }: { id: string }) => {
        const [m] = await db.select().from(maintenance).where(eq(maintenance.id, id));
        if (!m) throw new NotFoundError("No such log entry");
        const { name } = await assertScope(db, m.scopeType as CareScope, m.scopeId);
        return `Delete the “${m.kind.replace(/_/g, " ")}” log on ${name} from ${await day(m.time)}? This can't be undone.`;
      },
      ({ id }) =>
        inGroup(randomUUID(), () =>
          db.transaction(async (tx) => {
            await deleteMaintenance(tx, id);
            await reopenTaskFor(tx, id);
            return { deleted: id };
          }),
        ),
    ),
  );

  server.registerTool(
    "delete_reading",
    {
      title: "Delete reading",
      description: `Delete a manual reading (an id from history, "reading:<id>"; adjust tasks follow the latest reading left) or a light or probe temperature reading (the id log_env_reading or get_series gave).${NOTE}`,
      inputSchema: { id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ id }: { id: string }) => {
        const rows = await db.select().from(manualReading).where(eq(manualReading.entryId, id));
        if (!rows.length) {
          const env = await describeEnvReading(db, id);
          if (!env) throw new NotFoundError("No such reading");
          const what =
            env.metric === "lux"
              ? `light reading ${env.value.toLocaleString("en-US")} lx`
              : `probe reading ${env.value} °C`;
          return `Delete the ${what} on ${env.name} from ${await day(env.time)}? This can't be undone.`;
        }
        const { name } = await assertScope(db, rows[0]!.scopeType as CareScope, rows[0]!.scopeId);
        const label: Record<string, string> = { ph: "pH", ec: "EC", water_c: "water °C" };
        const values = rows.map((r) => `${label[r.metric] ?? r.metric} ${measuredText(r.metric, r.value)}`).join(", ");
        return `Delete the reading ${values} on ${name} from ${await day(rows[0]!.time)}? This can't be undone.`;
      },
      async ({ id }) => {
        const manual = await db
          .select({ id: manualReading.id })
          .from(manualReading)
          .where(eq(manualReading.entryId, id))
          .limit(1);
        if (!manual.length) {
          await deleteEnvReading(db, id);
          return { deleted: id };
        }
        return inGroup(randomUUID(), () =>
          db.transaction(async (tx) => {
            const scope = await deleteReading(tx, id);
            await recheckReadings(tx, config, scope);
            return { deleted: id };
          }),
        );
      },
    ),
  );

  server.registerTool(
    "delete_journal_entry",
    {
      title: "Delete journal entry",
      description: `Delete a note from a plant or a seed batch: give plant_id or batch_id (it can be brought back with restore_journal_entry).${NOTE}`,
      inputSchema: { plant_id: z.uuid().optional(), batch_id: z.uuid().optional(), id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ plant_id, batch_id, id }: { plant_id?: string; batch_id?: string; id: string }) => {
        const owner = noteOwner({ plant_id, batch_id });
        const [j] = await db
          .select()
          .from(journalEntry)
          .where(
            and(
              eq(journalEntry.id, id),
              typeof owner === "string" ? eq(journalEntry.plantId, owner) : eq(journalEntry.batchId, owner.batchId),
            ),
          );
        if (!j) throw new NotFoundError("No such journal entry");
        const text = j.text.length > 60 ? `${j.text.slice(0, 60)}…` : j.text;
        const on =
          typeof owner === "string"
            ? await plantName(db, owner)
            : `the ${(await noteTarget(db, owner)).target.label} seed batch`;
        return `Delete the note “${text}” on ${on} from ${await day(j.time)}?`;
      },
      async ({ plant_id, batch_id, id }) => {
        await deleteJournal(db, config.photoDir, noteOwner({ plant_id, batch_id }), id);
        return { deleted: id, restore_with: "restore_journal_entry" };
      },
    ),
  );

  server.registerTool(
    "restore_journal_entry",
    {
      title: "Restore journal entry",
      description: "Bring back a deleted journal note (the ids delete_journal_entry was given).",
      inputSchema: { plant_id: z.uuid().optional(), batch_id: z.uuid().optional(), id: z.uuid() },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ plant_id, batch_id, id }) =>
      run(async () => {
        await restoreJournal(db, noteOwner({ plant_id, batch_id }), id);
        return { restored: id };
      }),
  );

  server.registerTool(
    "delete_harvest",
    {
      title: "Delete harvest",
      description: `Delete a harvest entry (an id from history, "harvest:<id>").${NOTE}`,
      inputSchema: { plant_id: z.uuid(), id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ plant_id, id }: { plant_id: string; id: string }) => {
        const [h] = await db
          .select()
          .from(harvest)
          .where(and(eq(harvest.id, id), eq(harvest.plantId, plant_id)));
        if (!h) throw new NotFoundError("No such harvest");
        const what = [h.count && `${h.count} fruit`, h.weightG && `${h.weightG} g`].filter(Boolean).join(", ");
        return `Delete the harvest${what ? ` of ${what}` : ""} from ${await plantName(db, plant_id)} on ${await day(h.time)}? This can't be undone.`;
      },
      async ({ plant_id, id }) => {
        await deleteHarvest(db, plant_id, id);
        return { deleted: id };
      },
    ),
  );

  server.registerTool(
    "delete_health_score",
    {
      title: "Delete health score",
      description: `Delete a health score (an id from history).${NOTE}`,
      inputSchema: { plant_id: z.uuid(), id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ plant_id, id }: { plant_id: string; id: string }) => {
        const [s] = await db
          .select()
          .from(healthScore)
          .where(and(eq(healthScore.id, id), eq(healthScore.plantId, plant_id)));
        if (!s) throw new NotFoundError("No such health score");
        return `Delete the health score ${s.score}/5 on ${await plantName(db, plant_id)} from ${await day(s.time)}? This can't be undone.`;
      },
      async ({ plant_id, id }) => {
        await deleteHealthScore(db, plant_id, id);
        return { deleted: id };
      },
    ),
  );

  server.registerTool(
    "delete_treatment",
    {
      title: "Delete treatment",
      description: `Delete a treatment from a health issue (ids from get_plant).${NOTE}`,
      inputSchema: { plant_id: z.uuid(), issue_id: z.uuid(), id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ plant_id, issue_id, id }: { plant_id: string; issue_id: string; id: string }) => {
        const [row] = await db
          .select({ what: treatment.what, time: treatment.time, issue: healthIssue.name })
          .from(treatment)
          .innerJoin(healthIssue, eq(healthIssue.id, treatment.healthIssueId))
          .where(and(eq(treatment.id, id), eq(healthIssue.id, issue_id), eq(healthIssue.plantId, plant_id)));
        if (!row) throw new NotFoundError("No such treatment");
        return `Delete the treatment “${row.what}” for ${row.issue} on ${await plantName(db, plant_id)} from ${await day(row.time)}? This can't be undone.`;
      },
      async ({ plant_id, issue_id, id }) => {
        await deleteTreatment(db, plant_id, issue_id, id);
        return { deleted: id };
      },
    ),
  );

  server.registerTool(
    "delete_location",
    {
      title: "Delete room",
      description: `Delete an empty room (no racks, systems or vessels, archived or retired ones included).${NOTE}`,
      inputSchema: { location_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ location_id }: { location_id: string }) => {
        const [r] = await db.select().from(location).where(eq(location.id, location_id));
        if (!r) throw new NotFoundError("No such room");
        return `Delete the room “${r.name}”? This can't be undone.`;
      },
      ({ location_id }) => deleteLocation(db, location_id).then((r) => ({ deleted: r })),
    ),
  );

  server.registerTool(
    "delete_area",
    {
      title: "Delete area",
      description: `Delete an area. What stands in it stays in the room with no area; lights set on the area keep lighting the same things (their scope becomes those things).${NOTE}`,
      inputSchema: { area_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ area_id }: { area_id: string }) => {
        const [a] = await db
          .select({ name: area.name, room: location.name })
          .from(area)
          .innerJoin(location, eq(location.id, area.locationId))
          .where(eq(area.id, area_id));
        if (!a) throw new NotFoundError(AREA_MESSAGES.unknownArea);
        // Everything in it stays in the room (retired and archived too); devices keep reaching only the live ones.
        const [held] = (await db.execute(sql`
          SELECT (SELECT count(*) FROM system WHERE area_id = ${area_id})
               + (SELECT count(*) FROM vessel WHERE area_id = ${area_id}) AS n`)) as unknown as { n: number }[];
        const n = Number(held?.n ?? 0);
        const live = (await areaMembers(db, [area_id])).get(area_id)?.length ?? 0;
        const pickers = await pickersOf(db, area_id);
        const devices =
          pickers.length && live
            ? (
                await db
                  .select({ name: equipment.name })
                  .from(equipment)
                  .where(and(inArray(equipment.id, pickers), eq(equipment.status, "active")))
                  .orderBy(asc(equipment.name))
              ).map((e) => e.name)
            : [];
        const things =
          n === 0
            ? "It holds nothing."
            : `Its ${n === 1 ? "1 thing stays" : `${n} things stay`} in ${a.room} with no area.`;
        const keep = devices.length
          ? ` ${devices.join(", ")} ${devices.length === 1 ? "keeps" : "keep"} ${live === 1 ? "reaching it" : "reaching them"}.`
          : "";
        return `Delete the area “${a.name}” in ${a.room}? ${things}${keep}${readingsGo(await countEnvReadings(db, "area", area_id))}`;
      },
      ({ area_id }) => deleteArea(db, area_id).then((r) => ({ deleted: r })),
    ),
  );

  server.registerTool(
    "delete_packet",
    {
      title: "Delete seed packet",
      description: `Delete a seed packet added by mistake (only one nothing was sown from; otherwise use_up_packet).${NOTE}`,
      inputSchema: { packet_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ packet_id }: { packet_id: string }) => {
        const [p] = await db.select().from(seedPacket).where(eq(seedPacket.id, packet_id));
        if (!p) throw new NotFoundError("No such packet");
        const [s] = await db.select({ data: species.data }).from(species).where(eq(species.id, p.speciesId));
        const name = p.cultivar ?? (s?.data as { names: { common: string } } | undefined)?.names.common ?? "";
        return `Delete the seed packet “${name}”${await withPrice("packet", packet_id)}? This can't be undone.`;
      },
      ({ packet_id }) => deletePacket(db, config.photoDir, packet_id),
    ),
  );

  server.registerTool(
    "remove_wish",
    {
      title: "Remove wish",
      description: `Remove a wish from the wishlist (to undo a got, use put_back_wish).${NOTE}`,
      inputSchema: { wish_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ wish_id }: { wish_id: string }) => {
        const [w] = await db.select().from(wish).where(eq(wish.id, wish_id));
        if (!w) throw new NotFoundError("No such wish");
        return `Remove the wish “${await wishLabel(db, w)}”? This can't be undone.`;
      },
      ({ wish_id }) => deleteWish(db, wish_id),
    ),
  );

  server.registerTool(
    "delete_equipment",
    {
      title: "Delete equipment",
      description: `Delete equipment added by mistake. Equipment that's gone should be retired (retire_equipment) so its history stays.${NOTE}`,
      inputSchema: { equipment_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ equipment_id }: { equipment_id: string }) => {
        const [e] = await db.select({ name: equipment.name }).from(equipment).where(eq(equipment.id, equipment_id));
        if (!e) throw new NotFoundError("No such equipment");
        const goes = equipmentGoes(await deleteCountsOf(db, equipment_id));
        return `Delete the equipment “${e.name}”${await withPrice("equipment", equipment_id)}?${goes} This can't be undone.`;
      },
      ({ equipment_id }) => deleteEquipment(db, config.photoDir, equipment_id),
    ),
  );

  server.registerTool(
    "retire_equipment",
    {
      title: "Retire equipment",
      description: `Equipment that's gone or replaced. It leaves the lists but keeps its history; restore_equipment undoes it.${NOTE}`,
      inputSchema: { equipment_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ equipment_id }: { equipment_id: string }) => {
        const [e] = await db.select({ name: equipment.name }).from(equipment).where(eq(equipment.id, equipment_id));
        if (!e) throw new NotFoundError("No such equipment");
        return `Stop using “${e.name}”? It stays in the history.`;
      },
      ({ equipment_id }) => retireEquipment(db, equipment_id),
    ),
  );

  server.registerTool(
    "delete_product",
    {
      title: "Delete product",
      description: `Delete a product added by mistake. Only one that was never used; otherwise archive_product.${NOTE}`,
      inputSchema: { product_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ product_id }: { product_id: string }) => {
        const [p] = await db.select({ name: product.name }).from(product).where(eq(product.id, product_id));
        if (!p) throw new NotFoundError("No such product");
        return `Delete the product “${p.name}” and any photos of it? This can't be undone.`;
      },
      ({ product_id }) => deleteProduct(db, config.photoDir, product_id),
    ),
  );

  server.registerTool(
    "delete_usage",
    {
      title: "Delete product use",
      description: `Delete one logged use of a product (an id from get_product or list_uses). % left goes back up.${NOTE}`,
      inputSchema: { use_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ use_id }: { use_id: string }) => {
        const [row] = await db.select().from(productUse).where(eq(productUse.id, use_id));
        if (!row) throw new NotFoundError("No such use");
        const [u] = await useViews(db, [row]);
        return `Delete the use of ${u!.amount} ${u!.unit} ${u!.product_name} on ${u!.target.name} from ${await day(row.time)}? This can't be undone.`;
      },
      ({ use_id }) => deleteUse(db, use_id),
    ),
  );

  server.registerTool(
    "retire_system",
    {
      title: "Retire system",
      description: `Retire a system that's taken down (no plants left in it). Retired systems keep their history but can't be changed or used; only a pot comes back, when the last plant in it is brought back.${NOTE}`,
      inputSchema: { system_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ system_id }: { system_id: string }) => {
        const [s] = await db.select().from(system).where(eq(system.id, system_id));
        if (!s) throw new NotFoundError("No such system");
        return `Retire ${s.name}? A retired system keeps its history but can't be changed or used.`;
      },
      ({ system_id }) => retireSystem(db, system_id),
    ),
  );

  server.registerTool(
    "delete_node_template",
    {
      title: "Delete node template",
      description: `Delete one of the grower's own node templates (a built-in can't be deleted). Nodes that use it keep their own settings.${NOTE}`,
      inputSchema: { template_id: z.string().min(1).max(40) },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ template_id }: { template_id: string }) => {
        const t = (await listTemplates(db)).find((x) => x.key === template_id);
        if (!t) throw new NotFoundError("No such template");
        if (t.builtin) throw new ConflictError("Built-in templates can't be changed");
        const n = t.node_count;
        const uses =
          n === 0
            ? "No node uses it."
            : n === 1
              ? "1 node keeps its own settings."
              : `${n} nodes keep their own settings.`;
        return `Delete the template ${t.name}? ${uses}`;
      },
      ({ template_id }) =>
        db.transaction((tx) => deleteTemplate(tx, template_id)).then(() => ({ deleted: template_id })),
    ),
  );

  server.registerTool(
    "end_plant",
    {
      title: "End plant",
      description: `A plant's life in the app ends: dead, given_away, composted, lost, or divided (split into new plants, which then name it as parent_plant_id). Its open health issues are resolved. bring_back_plant brings it back at any time; undo takes the ending back within 7 days.${NOTE}`,
      inputSchema: {
        plant_id: z.uuid(),
        status: z.enum(END_STATUSES),
        at: z
          .string()
          .max(40)
          .optional()
          .describe("When: the grower's local time YYYY-MM-DDTHH:mm, or ISO 8601 with an offset. Default now."),
        // One text with the reason every tool takes (reasons.ts sets its limit).
        reason: z.string().max(ACTIVITY_REASON_MAX).optional(),
      },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ plant_id, status }: { plant_id: string; status: string; at?: string; reason?: string }) => {
        const words: Record<string, string> = {
          dead: "as dead",
          given_away: "as given away",
          composted: "as composted",
          lost: "as lost",
          divided: "as divided into new plants",
        };
        return `End ${await plantName(db, plant_id)} ${words[status] ?? status}? It can be brought back later.`;
      },
      async ({ plant_id, status, at, reason }) =>
        endPlant(db, plant_id, {
          status: status as (typeof END_STATUSES)[number],
          at: await resolveAt(db, config, at),
          reason,
        }),
    ),
  );

  server.registerTool(
    "bring_back_plant",
    {
      title: "Bring back plant",
      description: `Bring an ended plant back into the grower's plants with all its history. Care reminders start again from today and issues resolved at the end stay resolved. Without target it comes back not placed; give its old place or another one to place it (it never moves another plant; an archived or retired pot it emptied comes back with it). undo: true is only for an ending made by mistake just now: same place, and the issues the ending resolved are open again.${NOTE}`,
      inputSchema: {
        plant_id: z.uuid(),
        target: PlacementTargetSchema.optional().describe("Where it goes. Leave out to leave it not placed."),
        undo: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ plant_id, target, undo }) =>
      run(async () => {
        const input = BringBackSchema.parse({ target, undo });
        return bringBackPlant(db, plant_id, input, await timezoneFor(db, config));
      }),
  );

  /** A plain date "2026-11-14" → "14 Nov". */
  const dateText = (d: string) => day(new Date(`${d}T12:00:00Z`));

  server.registerTool(
    "undo_graduation",
    {
      title: "Undo graduation",
      description: `Put a plant graduated too early back into its seed batch as a seedling: one more is left in the batch, its notes, its photos (and its notes' photos) move to the batch, its own care reminders and its finished tasks are kept in Activity, and the plant is removed (not ended). Only for a living plant from a batch with nothing but photos and notes.${NOTE}`,
      inputSchema: { plant_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ plant_id }: { plant_id: string }) => {
        // Refusals (not from a batch, ended, has history) come before the form, so the grower is only asked when it can work.
        const { plant: p, batch, label } = await canUngraduate(db, plant_id);
        return `Put ${p.name} back into its ${label} batch sown ${await dateText(batch.sownAt)}? The plant is removed; its photos and notes move to the batch; its own reminders stay in Activity.`;
      },
      async ({ plant_id }) => ungraduate(db, config.photoDir, plant_id, await timezoneFor(db, config)),
    ),
  );

  server.registerTool(
    "undo",
    {
      title: "Undo a change",
      description: `Undo a change from the last 7 days, the grower's or an assistant's: adding plants, moving a plant, its stage, ending it, a seed batch's count, graduating seedlings. entry_id comes from recent_activity (undo.can) or the undoable list of history and get_batch. all: true also undoes what was done together with it (undo.together says how many), as far as it can: the answer names each part it can't and why. The entry stays in Activity, marked undone; an undo can't be undone.${NOTE}`,
      inputSchema: {
        entry_id: z.uuid().describe("The id of an Activity entry"),
        all: z.boolean().optional().describe("Also undo everything done together with it. Default false."),
      },
      annotations: CONFIRMED,
    },
    ({ entry_id, all = false }, extra: Extra) =>
      run(async () => {
        // The grower is only asked when something can be undone, and gets exactly what the form said or nothing.
        const { refusal, check, ...preview } = await previewUndo(db, config, entry_id, all);
        if (refusal) return refuse([refusal.why, refusal.next].filter(Boolean).join(" "));
        const ok = await confirmWithGrower(server, extra, undoQuestion({ ...preview, refusal, check }));
        if (ok === "no_forms") return refuse(NO_FORMS);
        if (!ok) return refuse(NOT_CONFIRMED);
        const out = await undoChange(db, config, entry_id, { all, check });
        announceUndone(bus, out.parts);
        return out;
      }),
  );

  server.registerTool(
    "delete_purchase",
    {
      title: "Delete purchase",
      description: `Delete a purchase with its lines and receipts. What was linked to its lines (packets, equipment, plants, containers) stays, with no price.${NOTE}`,
      inputSchema: { purchase_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ purchase_id }: { purchase_id: string }) => {
        const p = await getPurchase(db, purchase_id);
        const total = (await moneyFormatter(db, config))(p.total_minor);
        const label = [p.shop, await dateText(p.bought_on)].filter(Boolean).join(", ");
        return `Delete the purchase “${label}” (${total})? This can't be undone.`;
      },
      ({ purchase_id }) => deletePurchase(db, config.photoDir, purchase_id),
    ),
  );

  server.registerTool(
    "delete_energy_price",
    {
      title: "Delete electricity price",
      description: `Delete one electricity price (ids from list_energy_prices). Days it covered fall back to the price before it, or to no money.${NOTE}`,
      inputSchema: { price_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ price_id }: { price_id: string }) => {
        const [row] = await db.select().from(energyPrice).where(eq(energyPrice.id, price_id));
        if (!row) throw new NotFoundError("No such price");
        return `Delete the electricity price from ${await dateText(row.fromOn)}? This can't be undone.`;
      },
      async ({ price_id }) => {
        await deleteEnergyPrice(db, price_id);
        return { deleted: price_id };
      },
    ),
  );

  server.registerTool(
    "delete_market_price",
    {
      title: "Delete market price",
      description: `Delete one market price of a species (ids from list_market_prices). Harvests it valued fall back to the price before it, or to no value.${NOTE}`,
      inputSchema: { species_id: z.string(), price_id: z.uuid() },
      annotations: CONFIRMED,
    },
    guarded(
      async ({ species_id, price_id }: { species_id: string; price_id: string }) => {
        const [row] = await db
          .select()
          .from(marketPrice)
          .where(and(eq(marketPrice.id, price_id), eq(marketPrice.speciesId, species_id)));
        if (!row) throw new NotFoundError("No such price");
        const [s] = await db.select({ data: species.data }).from(species).where(eq(species.id, species_id));
        const name = (s?.data as { names: { common: string } } | undefined)?.names.common ?? species_id;
        return `Delete the ${name} price from ${await dateText(row.fromOn)}? This can't be undone.`;
      },
      async ({ species_id, price_id }) => {
        await deleteMarketPrice(db, species_id, price_id);
        return { deleted: price_id };
      },
    ),
  );
}
