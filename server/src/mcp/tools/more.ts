import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  AFTER_SPROUTING,
  aliasesField,
  CARE_KINDS,
  LayoutSchema,
  RuleInputSchema,
  RulePatchSchema,
  SpeciesInputSchema,
  SystemPatchSchema,
  UPKEEP_SCOPES,
} from "@rhizel/shared";
import { z } from "zod";
import { undoableChanges } from "../../activity/undo.js";
import { careStatus, createRule, patchRule } from "../../care/rules.js";
import { skipTask } from "../../care/tasks.js";
import { scopeTimeline } from "../../care/timeline.js";
import { speciesHeat } from "../../gear/heatRecord.js";
import { createRack, patchRack } from "../../places/racks.js";
import { patchLocation } from "../../places/rooms.js";
import { changeLayout, patchSystem } from "../../places/service.js";
import { addHealthScore, addTreatment, patchHealthScore } from "../../plants/logs.js";
import { plantTimeline } from "../../plants/timeline.js";
import { timezoneFor } from "../../settings/service.js";
import { getSpecies, updateSpecies } from "../../species/service.js";
import type { McpDeps } from "../server.js";
import { usesField } from "./gear.js";
import { resolveAt, run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const at = z
  .string()
  .max(40)
  .optional()
  .describe("When: the grower's local time YYYY-MM-DDTHH:mm, or ISO 8601 with an offset. Default now.");
/** Care and history also cover equipment (a hand tool or a light); readings do not. */
const scope = { scope_type: z.enum(UPKEEP_SCOPES), scope_id: z.uuid() };
const dims = z.object({ w: z.number().positive(), d: z.number().positive(), h: z.number().positive() });

/** Reminders, treatments, scores, room/rack/system/species edits, skipping tasks, and the reads they need. */
export function registerMoreTools(server: McpServer, { db, config }: McpDeps): void {
  const when = (v: string | undefined) => resolveAt(db, config, v);

  // ------------------------------------------------------------------------------------------ reads
  server.registerTool(
    "get_care",
    {
      title: "Get care",
      description:
        "Care status of a plant (with its system's or vessel's), a system, a vessel or a piece of equipment (scope_type equipment): each kind's reminder (rule_id, every_days, on/off), when it was last done and when it is due.",
      inputSchema: scope,
      annotations: READ,
    },
    ({ scope_type, scope_id }) => run(() => careStatus(db, config, scope_type, scope_id)),
  );

  server.registerTool(
    "history",
    {
      title: "History",
      description:
        'The timeline of a plant, system, vessel or piece of equipment, newest first, with entry ids ("maintenance:<id>", "reading:<id>", "journal:<id>", "harvest:<id>", …). The part after the colon is the id the delete tools take. `undoable` lists the changes to it the undo tool may still take back, with their entry_id.',
      inputSchema: { ...scope, limit: z.number().int().min(1).max(200).default(30) },
      annotations: READ,
    },
    ({ scope_type, scope_id, limit }) =>
      run(async () => {
        const events =
          scope_type === "plant"
            ? await plantTimeline(db, scope_id, await timezoneFor(db, config))
            : await scopeTimeline(db, scope_type, scope_id, await timezoneFor(db, config));
        const sorted = [...events].sort((a, b) => b.time.localeCompare(a.time));
        const undoable = await undoableChanges(db, { type: scope_type, id: scope_id });
        return { events: sorted.slice(0, limit), more: sorted.length > limit, undoable };
      }),
  );

  server.registerTool(
    "get_species",
    {
      title: "Get species",
      description:
        "A species' whole document: names, kind, stages, care profiles per stage, icon, seed_life_years (how long its seeds keep), harvest (false: not grown for food), and whether it is built in. heat compares its seed batches sprouted on heat with those without: counts always, rates and days to the first sprout only when enough is true (2 batches and 20 seeds on each side). left_out batches are on neither side. It is what happened here, not proof that heat helps.",
      inputSchema: { id: z.string().min(1).max(80) },
      annotations: READ,
    },
    ({ id }) =>
      run(async () => ({
        ...(await getSpecies(db, id)),
        heat: await speciesHeat(db, id, await timezoneFor(db, config)),
      })),
  );

  // ------------------------------------------------------------------------------------------ care
  server.registerTool(
    "add_care_rule",
    {
      title: "Add care reminder",
      description:
        "A repeating reminder on a plant, system, vessel or piece of equipment: a kind every N days (null: logged but never reminded). A custom kind needs text. Reservoir kinds go on the system. Equipment (a hand tool such as a pH pen, or any device) only takes clean, check, calibrate or custom. Use update_care_rule to change one that exists (get_care shows them).",
      inputSchema: {
        ...scope,
        kind: z.enum(CARE_KINDS),
        every_days: z.number().int().min(1).max(365).nullable(),
        text: z.string().trim().min(1).max(120).optional(),
      },
      annotations: WRITE,
    },
    (args) => run(() => db.transaction((tx) => createRule(tx, RuleInputSchema.parse(args)))),
  );

  server.registerTool(
    "update_care_rule",
    {
      title: "Update care reminder",
      description: "Change a reminder's interval in days, or turn it off/on (enabled). The clock restarts today.",
      inputSchema: {
        rule_id: z.uuid(),
        every_days: z.number().int().min(1).max(365).nullable().optional(),
        enabled: z.boolean().optional(),
      },
      annotations: WRITE,
    },
    ({ rule_id, ...patch }) => run(() => db.transaction((tx) => patchRule(tx, rule_id, RulePatchSchema.parse(patch)))),
  );

  server.registerTool(
    "skip_task",
    {
      title: "Skip task",
      description:
        "Skip a task from whats_due this time (no care is logged): a reminder restarts from today, a one-off is dropped. When clearing several late tasks at once, leave the tray check (check_trays): it is a safety check.",
      inputSchema: { task_id: z.string().max(60) },
      annotations: WRITE,
    },
    ({ task_id }) =>
      run(async () => {
        await db.transaction((tx) => skipTask(tx, task_id));
        return { skipped: task_id };
      }),
  );

  // ------------------------------------------------------------------------------------------ health
  server.registerTool(
    "add_treatment",
    {
      title: "Add treatment",
      description: "What was done about an open health issue (from get_plant): “Wiped off by hand”, “Neem spray”.",
      inputSchema: {
        plant_id: z.uuid(),
        issue_id: z.uuid(),
        what: z.string().trim().min(1).max(200),
        note: z.string().max(5000).optional(),
        uses: usesField,
        at,
      },
      annotations: WRITE,
    },
    ({ plant_id, issue_id, at: t, ...rest }) =>
      run(async () => addTreatment(db, plant_id, issue_id, { ...rest, at: await when(t) })),
  );

  server.registerTool(
    "log_health_score",
    {
      title: "Log health score",
      description: "How the plant looks overall, 1 (dying) to 5 (thriving).",
      inputSchema: { plant_id: z.uuid(), score: z.number().int().min(1).max(5), at },
      annotations: WRITE,
    },
    ({ plant_id, score, at: t }) => run(async () => addHealthScore(db, plant_id, { score, at: await when(t) })),
  );

  server.registerTool(
    "update_health_score",
    {
      title: "Update health score",
      description: "Correct a logged health score: the score, the time, or both. The id comes from the history tool.",
      inputSchema: { plant_id: z.uuid(), id: z.uuid(), score: z.number().int().min(1).max(5).optional(), at },
      annotations: WRITE,
    },
    ({ plant_id, id, score, at: t }) =>
      run(async () => patchHealthScore(db, plant_id, id, { score, at: await when(t) })),
  );

  // ------------------------------------------------------------------------------------------ places
  server.registerTool(
    "update_location",
    {
      title: "Update room",
      description: "Rename a room (names are unique, ignoring case), change its notes or its sort order.",
      inputSchema: {
        location_id: z.uuid(),
        name: z.string().trim().min(1).max(80).optional(),
        notes: z.string().max(2000).nullable().optional(),
        sort: z.number().int().optional(),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    ({ location_id, ...patch }) => run(() => patchLocation(db, location_id, patch as never)),
  );

  server.registerTool(
    "create_rack",
    {
      title: "Create rack",
      description: "A shelf or rack in a room; systems can stand on it (create_system / update_system rack_id).",
      inputSchema: {
        location_id: z.uuid(),
        name: z.string().trim().min(1).max(80),
        dims_cm: dims.optional(),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    (args) => run(() => createRack(db, args)),
  );

  server.registerTool(
    "update_rack",
    {
      title: "Update rack",
      description: "Rename a rack, change its size, or move it (and every system on it) to another room.",
      inputSchema: {
        rack_id: z.uuid(),
        name: z.string().trim().min(1).max(80).optional(),
        location_id: z.uuid().optional(),
        dims_cm: dims.nullable().optional(),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    ({ rack_id, ...patch }) => run(() => patchRack(db, rack_id, patch)),
  );

  server.registerTool(
    "update_system",
    {
      title: "Update system",
      description:
        "Rename a system, change its notes or container, put it on or take it off a rack, put it in an area of its room (area_id, null for none), or move it to another room (its area clears unless one in that room is given). Layout changes go through change_layout.",
      inputSchema: { system_id: z.uuid(), ...SystemPatchSchema.shape },
      annotations: WRITE,
    },
    ({ system_id, ...patch }) => run(() => patchSystem(db, system_id, SystemPatchSchema.parse(patch))),
  );

  server.registerTool(
    "change_layout",
    {
      title: "Change layout",
      description:
        "A system's new site layout (grid rows × cols, or single). Spots with plants must stay; the app refuses otherwise.",
      inputSchema: { system_id: z.uuid(), layout: LayoutSchema },
      annotations: WRITE,
    },
    ({ system_id, layout }) => run(() => changeLayout(db, system_id, layout)),
  );

  // ------------------------------------------------------------------------------------------ species
  server.registerTool(
    "update_species",
    {
      title: "Update species",
      description:
        "Replace a species' document (names, kind, stages, profiles, icon, seed_life_years, harvest, after_sprouting), e.g. to change targets. Leaving seed_life_years, harvest or after_sprouting out keeps it; null clears seed_life_years or after_sprouting; harvest false hides the Harvest button on its plants; after_sprouting says what happens once its seeds are up: off_heat (or no answer) reminds the grower to take the tray off its heat mat, keep_warm never does. Send the whole document: read it with get_species first and change only what the grower asked. Built-in species become “edited” and stop following updates.",
      inputSchema: {
        id: z.string().min(1).max(80),
        names: z.object({ common: z.string().min(1).max(80), latin: z.string().max(120).optional() }),
        kind: z.enum(["hydro", "soil", "both"]),
        stages: z.array(z.string()).min(1),
        profiles: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
        icon: z.string().optional(),
        seed_life_years: z.number().int().min(1).max(20).nullable().optional(),
        harvest: z.boolean().optional(),
        after_sprouting: z.enum(AFTER_SPROUTING).nullable().optional(),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    (args) => run(() => updateSpecies(db, SpeciesInputSchema.parse(args))),
  );
}
