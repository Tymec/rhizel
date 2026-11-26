import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  CARE_KINDS,
  CARE_SCOPES,
  CareDataSchema,
  HarvestInputSchema,
  MaintenanceInputSchema,
  PlacementTargetSchema,
  PlantInputSchema,
  ReadingInputSchema,
  SPECIES_STAGES,
  SystemInputSchema,
} from "@rhizel/shared";
import { z } from "zod";
import { inGroup } from "../../activity/context.js";
import { addMaintenance } from "../../care/logs.js";
import { completeTask, createOneOffTask, logReadingWithChecks, snoozeTask } from "../../care/tasks.js";
import { createLocation } from "../../places/rooms.js";
import { createSystem } from "../../places/service.js";
import { addHarvest, addJournal, patchHarvest } from "../../plants/logs.js";
import { createPlant, getPlantView, movePlant, setStage } from "../../plants/service.js";
import { timezoneFor, todayFor } from "../../settings/service.js";
import type { McpDeps } from "../server.js";
import { usesField } from "./gear.js";
import { resolveAt, run } from "./result.js";
import { WISH_GOT_HELP } from "./wishes.js";

/** Writes change the grower's records but never delete anything or touch the outside world. */
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const at = z
  .string()
  .max(40)
  .optional()
  .describe("When it happened: the grower's local time YYYY-MM-DDTHH:mm, or ISO 8601 with an offset. Default now.");
const scope = {
  scope_type: z.enum(CARE_SCOPES).describe("Care for a system's reservoir goes on the system"),
  scope_id: z.uuid(),
};

export function registerWriteTools(server: McpServer, { db, config }: McpDeps): void {
  const when = (v: string | undefined) => resolveAt(db, config, v);

  server.registerTool(
    "log_care",
    {
      title: "Log care",
      description:
        "Log care that was done: top-up, reservoir change, pH/EC adjust, clean, water, repot, … (not readings: use log_reading). Reservoir kinds logged on a plant go to its system. A repot starts the plant's settling-in period (back-dated with `at`).",
      inputSchema: {
        ...scope,
        kind: z.enum(CARE_KINDS).exclude(["reading"]),
        at,
        data: CareDataSchema.optional().describe("litres, product + ml, volume_l, pH/EC before and after"),
        note: z.string().max(2000).optional(),
        uses: usesField,
      },
      annotations: WRITE,
    },
    (args) =>
      run(async () => {
        const input = MaintenanceInputSchema.parse({ ...args, at: await when(args.at) });
        const out = await db.transaction((tx) => addMaintenance(tx, input));
        return input.kind === "repot"
          ? { ...out, settling_in: "A repot starts settling in (no feeding, water only when dry); see get_plant." }
          : out;
      }),
  );

  server.registerTool(
    "log_reading",
    {
      title: "Log reading",
      description:
        "Log a manual pH / EC (mS/cm) / water temperature reading. Out-of-range values open an adjust task automatically.",
      inputSchema: {
        ...scope,
        ph: z.number().min(0).max(14).optional(),
        ec: z.number().min(0).max(20).optional(),
        water_c: z.number().min(-5).max(50).optional(),
        at,
        note: z.string().max(2000).optional(),
      },
      annotations: WRITE,
    },
    (args) =>
      run(async () => logReadingWithChecks(db, config, ReadingInputSchema.parse({ ...args, at: await when(args.at) }))),
  );

  server.registerTool(
    "complete_task",
    {
      title: "Complete task",
      description: "Mark a task from whats_due done (logs the care). A reading task needs `reading`.",
      inputSchema: {
        task_id: z.string().max(60),
        at,
        data: CareDataSchema.optional(),
        uses: usesField,
        reading: z
          .object({ ph: z.number().optional(), ec: z.number().optional(), water_c: z.number().optional() })
          .optional(),
      },
      annotations: WRITE,
    },
    ({ task_id, ...rest }) =>
      run(async () => {
        const input = { ...rest, at: await when(rest.at) };
        return inGroup(randomUUID(), () => completeTask(db, config, task_id, input));
      }),
  );

  server.registerTool(
    "snooze_task",
    {
      title: "Snooze task",
      description: "Push a task from whats_due back by some days.",
      inputSchema: { task_id: z.string().max(60), days: z.number().int().min(1).max(30) },
      annotations: WRITE,
    },
    ({ task_id, days }) =>
      run(async () => {
        await db.transaction((tx) => snoozeTask(tx, config, task_id, days));
        return { snoozed: task_id, days };
      }),
  );

  server.registerTool(
    "add_reminder",
    {
      title: "Add reminder",
      description: "A one-off task for a day, e.g. “check the leak-test towels on Friday”. It shows in Today.",
      inputSchema: {
        ...scope,
        due: z.iso.date().describe("YYYY-MM-DD"),
        text: z.string().trim().min(1).max(120),
        kind: z.enum(CARE_KINDS).default("custom"),
      },
      annotations: WRITE,
    },
    (args) => run(() => db.transaction((tx) => createOneOffTask(tx, args))),
  );

  server.registerTool(
    "add_journal",
    {
      title: "Add journal note",
      description: "A note on a plant's journal.",
      inputSchema: { plant_id: z.uuid(), text: z.string().trim().min(1).max(5000), at },
      annotations: WRITE,
    },
    ({ plant_id, text, at: t }) => run(async () => addJournal(db, plant_id, { text, at: await when(t) })),
  );

  server.registerTool(
    "set_stage",
    {
      title: "Set stage",
      description: "Move a plant to a growth stage its species has (seedling, vegetative, flowering, fruiting, …).",
      inputSchema: { plant_id: z.uuid(), stage: z.enum(SPECIES_STAGES), at },
      annotations: WRITE,
    },
    ({ plant_id, stage, at: t }) => run(async () => setStage(db, plant_id, stage, await when(t))),
  );

  server.registerTool(
    "log_harvest",
    {
      title: "Log harvest",
      description: "A harvest from a plant: a count, a weight in grams, or each fruit's weight.",
      inputSchema: {
        plant_id: z.uuid(),
        count: z.number().int().positive().optional(),
        weight_g: z.number().positive().optional(),
        fruits_g: z.array(z.number().positive().max(100_000)).min(1).max(500).optional(),
        quality: z.number().int().min(1).max(5).optional(),
        note: z.string().max(5000).optional(),
        value_minor: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("What the harvest was worth in minor units (grosze/cents), overriding the market price. Optional."),
        at,
      },
      annotations: WRITE,
    },
    ({ plant_id, value_minor, ...rest }) =>
      run(async () => {
        const tz = await timezoneFor(db, config);
        const added = await addHarvest(
          db,
          plant_id,
          HarvestInputSchema.parse({ ...rest, at: await when(rest.at) }),
          tz,
        );
        return value_minor === undefined ? added : patchHarvest(db, plant_id, added.id, { value_minor }, tz);
      }),
  );

  server.registerTool(
    "create_location",
    {
      title: "Create room",
      description: "A new room (names are unique, ignoring case).",
      inputSchema: { name: z.string().trim().min(1).max(80), notes: z.string().max(2000).optional() },
      annotations: WRITE,
    },
    (args) => run(() => createLocation(db, args)),
  );

  server.registerTool(
    "create_system",
    {
      title: "Create system",
      description:
        "A new growing system in a room (optionally on a rack). Water systems start as commissioning until a 48 h leak test passes (read rhizel://docs/build-template and rhizel://docs/water-safety first).",
      inputSchema: SystemInputSchema.shape,
      annotations: WRITE,
    },
    (args) => run(() => createSystem(db, SystemInputSchema.parse(args))),
  );

  server.registerTool(
    "add_plants",
    {
      title: "Add plants",
      description: `Add one or more plants at once (one activity group). species_id is a species id from find; a target is a free site or a vessel. Give a plant or cutting wish's wish_id to mark that wish got (one plant per wish). ${WISH_GOT_HELP}`,
      inputSchema: { plants: z.array(PlantInputSchema).min(1).max(50) },
      annotations: WRITE,
    },
    ({ plants }) =>
      run(async () => {
        const ctx = { today: await todayFor(db, config) };
        return inGroup(randomUUID(), () =>
          db.transaction(async (tx) => {
            const out = [];
            for (const p of plants) out.push(await getPlantView(tx, await createPlant(tx, p, ctx)));
            return { plants: out.map((p) => ({ id: p.id, name: p.name, placement: p.placement })) };
          }),
        );
      }),
  );

  server.registerTool(
    "move_plant",
    {
      title: "Move plant",
      description: "Move a living plant to a free site or a vessel (or null to take it out).",
      inputSchema: { plant_id: z.uuid(), target: PlacementTargetSchema.nullable(), at },
      annotations: WRITE,
    },
    ({ plant_id, target, at: t }) => run(async () => movePlant(db, plant_id, target, await when(t))),
  );
}
