import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  AFTER_SPROUTING,
  aliasesField,
  BatchCountSchema,
  GraduateSchema,
  HEALTH_KINDS,
  HEALTH_SEVERITIES,
  HealthIssuePatchSchema,
  PLANT_TRACKING,
  PlantPatchSchema,
  ProfileSchema,
  RecoveryInputSchema,
  SeedBatchInputSchema,
  SeedBatchPatchSchema,
  SpeciesInputSchema,
  todayIn,
  VESSEL_KINDS,
  VESSEL_MEDIA,
  VESSEL_STATUSES,
  VesselInputSchema,
} from "@rhizel/shared";
import { z } from "zod";
import { addHealthIssue, listHealthIssues, patchHealthIssue, resolveIssue } from "../../plants/logs.js";
import { setRecovery } from "../../plants/recovery.js";
import { answerDrySuggestion, getPlantView, patchPlant } from "../../plants/service.js";
import { addCount, createBatch, graduate, patchBatch, setBatchStatus } from "../../propagation/batches.js";
import { createVessel, patchVessel } from "../../propagation/vessels.js";
import { timezoneFor } from "../../settings/service.js";
import { createSpecies } from "../../species/service.js";
import type { McpDeps } from "../server.js";
import { usesField } from "./gear.js";
import { resolveAt, run } from "./result.js";

const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const at = (what = "When it happened") =>
  z
    .string()
    .max(40)
    .optional()
    .describe(`${what}: the grower's local time YYYY-MM-DDTHH:mm, or ISO 8601 with an offset. Default now.`);
const date = (what: string) => z.iso.date().optional().describe(`${what} (YYYY-MM-DD). Default today.`);

/** Tools for what the app's Propagate, species and plant pages can do (vessels, batches, species, plant edits). */
export function registerInventoryTools(server: McpServer, { db, config }: McpDeps): void {
  const when = (v: string | undefined) => resolveAt(db, config, v);
  const tz = () => timezoneFor(db, config);

  // ------------------------------------------------------------------------------------ vessels
  server.registerTool(
    "create_vessel",
    {
      title: "Create vessel",
      description:
        "A propagation vessel in a room: a cube tray, jar, glass, pot (e.g. a seed tray) or other. Plants and seed batches go in vessels; systems are for growing setups (create_system).",
      inputSchema: {
        location_id: z.uuid().describe("A room id"),
        name: z.string().trim().min(1).max(80),
        kind: z.enum(VESSEL_KINDS),
        medium: z.enum(VESSEL_MEDIA),
        area_id: z.uuid().optional().describe("An area of that room (create_area / find kind area)"),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    (args) => run(() => createVessel(db, VesselInputSchema.parse(args))),
  );

  server.registerTool(
    "update_vessel",
    {
      title: "Update vessel",
      description:
        "Rename a vessel, change its kind or medium, put it in an area of its room (area_id, null for none), move it to another room (its area clears unless one in that room is given), or archive it (once empty).",
      inputSchema: {
        vessel_id: z.uuid(),
        name: z.string().trim().min(1).max(80).optional(),
        location_id: z.uuid().optional().describe("Move it to this room"),
        kind: z.enum(VESSEL_KINDS).optional(),
        medium: z.enum(VESSEL_MEDIA).optional(),
        status: z.enum(VESSEL_STATUSES).optional(),
        area_id: z.uuid().nullable().optional().describe("An area of its (new) room, or null for none"),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    ({ vessel_id, ...patch }) => run(() => patchVessel(db, vessel_id, patch)),
  );

  // ------------------------------------------------------------------------------------ seed batches
  server.registerTool(
    "sow_batch",
    {
      title: "Sow seed batch",
      description:
        "Seeds sown in a vessel from a seed packet (find kind packet, or add_packet first): how many, when (past dates are fine). Species and cultivar come from the packet; an exact packet counts down and refuses more than it has. Sprouts become plants later with graduate_seedlings.",
      inputSchema: {
        vessel_id: z.uuid(),
        packet_id: z.uuid(),
        sown_at: date("The day they were sown"),
        sown_count: z.number().int().min(1).max(1000),
        pretreatment: z
          .object({
            stratified_days: z.number().int().min(0).optional(),
            soaked_h: z.number().min(0).optional(),
            notes: z.string().max(2000).optional(),
          })
          .optional(),
        uses: usesField,
        ...aliasesField,
      },
      annotations: WRITE,
    },
    (args) =>
      run(async () => {
        const zone = await tz();
        return createBatch(db, SeedBatchInputSchema.parse(args), { today: todayIn(zone) }, zone);
      }),
  );

  server.registerTool(
    "record_batch_counts",
    {
      title: "Record batch counts",
      description:
        "How many seeds of a batch have sprouted so far and how many of those are alive (totals, not changes).",
      inputSchema: {
        batch_id: z.uuid(),
        sprouted: z.number().int().min(0),
        alive: z.number().int().min(0),
        at: at("When they were counted"),
      },
      annotations: WRITE,
    },
    ({ batch_id, ...rest }) =>
      run(async () => addCount(db, batch_id, BatchCountSchema.parse({ ...rest, at: await when(rest.at) }), await tz())),
  );

  server.registerTool(
    "graduate_seedlings",
    {
      title: "Graduate seedlings",
      description:
        "Turn seedlings of a batch into plants when they move to their own pot or system: one name and a target each (a vessel or site that isn't the batch's own vessel; null when the grower doesn't track where). A sprout still in the batch's tray isn't a plant yet: record it with record_batch_counts instead. Optionally count some as given away or composted, and mark the batch done.",
      inputSchema: GraduateSchema.extend({ batch_id: z.uuid() }).shape,
      annotations: WRITE,
    },
    ({ batch_id, ...rest }) =>
      run(async () => {
        const zone = await tz();
        return graduate(db, batch_id, GraduateSchema.parse(rest), { today: todayIn(zone) }, zone);
      }),
  );

  server.registerTool(
    "update_batch",
    {
      title: "Update batch",
      description:
        "Correct a seed batch: when it was sown, how many seeds (moves seeds to or from its exact packet), where they came from (only batches without a packet), the cultivar, or the day the first one came up (first_sprout_on; null if unknown). packet_id links a batch sown before packets existed to its packet (same species; takes no seeds), null unlinks it.",
      inputSchema: {
        batch_id: z.uuid(),
        sown_at: z.iso.date().optional().describe("YYYY-MM-DD"),
        sown_count: z.number().int().min(1).max(1000).optional(),
        seed_source: z.string().trim().max(200).nullable().optional(),
        cultivar: z.string().trim().max(80).nullable().optional(),
        first_sprout_on: z.iso.date().nullable().optional().describe("YYYY-MM-DD"),
        packet_id: z.uuid().nullable().optional(),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    ({ batch_id, ...patch }) =>
      run(async () => patchBatch(db, batch_id, SeedBatchPatchSchema.parse(patch), await tz())),
  );

  server.registerTool(
    "close_batch",
    {
      title: "Close batch",
      description: "Mark a seed batch done: everything that will come up has, or it never came up.",
      inputSchema: { batch_id: z.uuid() },
      annotations: WRITE,
    },
    ({ batch_id }) => run(async () => setBatchStatus(db, batch_id, "done", await tz())),
  );

  // ------------------------------------------------------------------------------------ species
  server.registerTool(
    "create_species",
    {
      title: "Create species",
      description:
        "A user species, when find has none that fits. id is a lowercase slug (the latin name, e.g. ocimum-basilicum). stages is an ordered subset of germinating, rooting, seedling, vegetative, flowering, fruiting, growing, dormant. profiles are keyed by stage or `default`: ph, ec (mS/cm), water_c, water_every_days, humidity_pct ([min, max]), fertilize_every_days, light, notes. Ask the grower before guessing targets.",
      inputSchema: {
        id: z.string().min(1).max(80),
        names: z.object({ common: z.string().min(1).max(80), latin: z.string().max(120).optional() }),
        kind: z.enum(["hydro", "soil", "both"]),
        stages: z.array(z.string()).min(1),
        profiles: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
        icon: z.string().optional().describe("pepper, tomato, berry, herb, leafy, cactus, foliage, flower or seedling"),
        seed_life_years: z
          .number()
          .int()
          .min(1)
          .max(20)
          .nullable()
          .optional()
          .describe("How many years its seeds usually keep (packets say sow soon in the last 6 months)"),
        harvest: z
          .boolean()
          .optional()
          .describe("false when it is not grown for food (a foliage plant): hides its Harvest button. Default true"),
        after_sprouting: z
          .enum(AFTER_SPROUTING)
          .nullable()
          .optional()
          .describe(
            "Once its seeds are up: off_heat (most kinds) or keep_warm (peppers and others that like it warm). Left out, the grower is still reminded to take the tray off its heat mat",
          ),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    (args) => run(() => createSpecies(db, SpeciesInputSchema.parse(args))),
  );

  // ------------------------------------------------------------------------------------ plants
  server.registerTool(
    "update_plant",
    {
      title: "Update plant",
      description:
        "Edit a plant: name, cultivar, species, the day it was acquired (its first stage and spot move with it), or the plant it was divided or cut from (parent_plant_id; null clears it; ended plants are fine).",
      inputSchema: {
        plant_id: z.uuid(),
        name: z.string().trim().min(1).max(80).optional(),
        cultivar: z.string().trim().max(80).nullable().optional(),
        species_id: z.string().min(1).optional(),
        acquired_at: z.iso.date().optional().describe("YYYY-MM-DD"),
        parent_plant_id: z.uuid().nullable().optional(),
        care_overrides: z
          .record(z.string(), ProfileSchema.nullable())
          .optional()
          .describe(
            "The plant's own care values per stage. Each stage you send replaces that stage's values (send all of them for it, read get_plant first); stages you leave out stay as they are, and null (or {}) clears a stage. dry_pct is the soil moisture (%) at or below which a soil pot node makes Water due, e.g. { vegetative: { dry_pct: 38 } }.",
          ),
        tracking: z
          .enum(PLANT_TRACKING)
          .optional()
          .describe("display: kept for looks (a leaf in a jar, a sealed terrarium): no stages, feeding or harvests"),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    ({ plant_id, care_overrides, ...patch }) =>
      run(async () => {
        let merged: Record<string, z.infer<typeof ProfileSchema>> | undefined;
        if (care_overrides) {
          merged = { ...(await getPlantView(db, plant_id)).care_overrides };
          for (const [stage, profile] of Object.entries(care_overrides)) {
            if (profile === null || Object.keys(profile).length === 0) delete merged[stage];
            else merged[stage] = profile;
          }
        }
        return patchPlant(db, plant_id, PlantPatchSchema.parse({ ...patch, care_overrides: merged }));
      }),
  );

  server.registerTool(
    "answer_dry_level_suggestion",
    {
      title: "Answer dry level suggestion",
      description:
        "A soil-pot plant's get_plant shows dry_level (pct, source, suggestion): the app learns a new level from the readings before its last 5 waterings. accept sets it for the plant's current stage (the same as care_overrides dry_pct); dismiss keeps the level and waits for 5 more waterings. Refused when there is no suggestion. Whether suggestions are made is a setting, app-only.",
      inputSchema: { plant_id: z.uuid(), answer: z.enum(["accept", "dismiss"]) },
      annotations: WRITE,
    },
    ({ plant_id, answer }) => run(() => answerDrySuggestion(db, plant_id, answer)),
  );

  server.registerTool(
    "set_recovery",
    {
      title: "Settling in",
      description:
        "A plant's settling-in period after a repot, division or new medium (no feeding, water only when dry). A repot logged with log_care starts it on its own. start (optionally back-dated with at, or with days), extend (by days, default 7, or to a last day `until`), or end it now.",
      inputSchema: {
        plant_id: z.uuid(),
        action: z.enum(["start", "extend", "end"]),
        at: z.string().max(40).optional().describe("start/end: local YYYY-MM-DDTHH:mm or ISO 8601. Default now."),
        days: z.number().int().min(1).max(180).optional(),
        until: z.iso.date().optional().describe("extend: the new last day, YYYY-MM-DD"),
      },
      annotations: WRITE,
    },
    ({ plant_id, ...input }) =>
      run(async () => {
        const parsed = RecoveryInputSchema.parse({ ...input, at: await when(input.at) });
        return db.transaction(async (tx) => {
          await setRecovery(tx, plant_id, parsed);
          return getPlantView(tx, plant_id);
        });
      }),
  );

  server.registerTool(
    "open_health_issue",
    {
      title: "Open health issue",
      description:
        "A problem on a plant (pest, disease, deficiency, damage, other) with a short name and severity. On an ended plant it is kept on its history, already resolved.",
      inputSchema: {
        plant_id: z.uuid(),
        kind: z.enum(HEALTH_KINDS),
        name: z.string().trim().min(1).max(80).describe("e.g. “Spider mites”, “Leaf drop, cold draught”"),
        severity: z.enum(HEALTH_SEVERITIES),
        started_at: at("When it was first seen"),
        note: z.string().max(5000).optional(),
      },
      annotations: WRITE,
    },
    ({ plant_id, ...input }) =>
      run(async () => {
        const { id } = await addHealthIssue(db, plant_id, { ...input, started_at: await when(input.started_at) });
        return (await listHealthIssues(db, plant_id)).find((i) => i.id === id);
      }),
  );

  server.registerTool(
    "update_health_issue",
    {
      title: "Update health issue",
      description:
        "Correct a health issue (ids from get_plant): its name, kind, severity, note, or when it started (e.g. it began weeks before it was entered).",
      inputSchema: {
        plant_id: z.uuid(),
        issue_id: z.uuid(),
        kind: z.enum(HEALTH_KINDS).optional(),
        name: z.string().trim().min(1).max(80).optional(),
        severity: z.enum(HEALTH_SEVERITIES).optional(),
        started_at: z.string().max(40).optional().describe("Local YYYY-MM-DDTHH:mm or ISO 8601"),
        note: z.string().max(5000).nullable().optional(),
      },
      annotations: WRITE,
    },
    ({ plant_id, issue_id, ...patch }) =>
      run(async () =>
        patchHealthIssue(
          db,
          plant_id,
          issue_id,
          HealthIssuePatchSchema.parse({ ...patch, started_at: await when(patch.started_at) }),
        ),
      ),
  );

  server.registerTool(
    "resolve_health_issue",
    {
      title: "Resolve health issue",
      description: "Mark an open health issue (from get_plant) resolved.",
      inputSchema: { plant_id: z.uuid(), issue_id: z.uuid(), at: at("When it was resolved") },
      annotations: WRITE,
    },
    ({ plant_id, issue_id, at: t }) => run(async () => resolveIssue(db, plant_id, issue_id, await when(t))),
  );
}
