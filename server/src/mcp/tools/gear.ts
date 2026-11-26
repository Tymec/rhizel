import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  CARE_SCOPES,
  ContainerInputSchema,
  DoseQuerySchema,
  EQUIPMENT_KINDS,
  EquipmentInputSchema,
  EquipmentPatchSchema,
  ProductInputSchema,
  ProductPatchSchema,
  SERVE_TARGETS,
  todayIn,
  USE_TARGETS,
  UseLogSchema,
  UseSetSchema,
  UsesSchema,
} from "@rhizel/shared";
import { z } from "zod";
import { suggestDose } from "../../gear/dose.js";
import { createEquipment, listEquipment, patchEquipment, restoreEquipment } from "../../gear/equipment.js";
import {
  archiveProduct,
  createProduct,
  getProduct,
  listProducts,
  openContainer,
  patchProduct,
  restoreProduct,
} from "../../gear/products.js";
import { appendLogUse, listUses, logUse, setLogUses } from "../../gear/uses.js";
import { timezoneFor } from "../../settings/service.js";
import type { McpDeps } from "../server.js";
import { resolveAt, run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const AMOUNTS =
  "Amounts are always in the small unit: ml (for ml or l products), g (for g or kg) or pcs. Container sizes are in the product's own unit.";
const LEFT = "left_pct is a rough guess (to the nearest 10), never real stock: don't warn or nag about it.";

/** The optional "what you used" on care, treatment, setup and sowing tools. */
export const usesField = UsesSchema.optional().describe(
  "Products used, [{product_id, amount}]: amounts in ml, g or pcs (the small unit). Optional.",
);

/** The grower's equipment, the shelf of products they use, and what was used where. Deletes and retiring are in confirmed.ts. */
export function registerGearTools(server: McpServer, { db, config }: McpDeps): void {
  const today = async () => todayIn(await timezoneFor(db, config));

  // ------------------------------------------------------------------------------------------ equipment
  server.registerTool(
    "list_equipment",
    {
      title: "List equipment",
      description:
        "Equipment (lights, pumps, fans, heaters) in a room, or serving one system, vessel or plant (give target_type and target_id together). Active first; retired ones only with include_retired.",
      inputSchema: {
        location_id: z.uuid().optional(),
        target_type: z.enum(SERVE_TARGETS).optional(),
        target_id: z.uuid().optional(),
        include_retired: z.boolean().optional(),
      },
      annotations: READ,
    },
    ({ include_retired, ...q }) =>
      run(async () => {
        if ((q.target_type === undefined) !== (q.target_id === undefined))
          throw new z.ZodError([
            { code: "custom", path: ["target_id"], message: "Give target_type and target_id together" },
          ]);
        return listEquipment(db, { ...q, include_retired: !!include_retired });
      }),
  );

  server.registerTool(
    "add_equipment",
    {
      title: "Add equipment",
      description: `A piece of equipment in a room (room ids from find). kind: ${EQUIPMENT_KINDS.join(", ")}. power: fixed (watts, hours_per_day) or none; fixed is the default. serves lists the systems, vessels or plants it serves; they must be in the same room.`,
      inputSchema: EquipmentInputSchema.shape,
      annotations: WRITE,
    },
    (args) => run(async () => createEquipment(db, EquipmentInputSchema.parse(args), await today())),
  );

  server.registerTool(
    "update_equipment",
    {
      title: "Update equipment",
      description:
        "Change equipment: name, kind, room (location_id), rack, power (fixed or none; none clears watts and hours), watts, hours_per_day, in_use_since, notes, or what it serves (serves replaces the whole list). Moving it to another room clears its rack unless one in that room is given, and drops what it served outside that room. Fields left out stay as they are.",
      inputSchema: { equipment_id: z.uuid(), ...EquipmentPatchSchema.shape },
      annotations: WRITE,
    },
    ({ equipment_id, ...patch }) => run(() => patchEquipment(db, equipment_id, EquipmentPatchSchema.parse(patch))),
  );

  server.registerTool(
    "restore_equipment",
    {
      title: "Restore equipment",
      description: "Put retired equipment back in use.",
      inputSchema: { equipment_id: z.uuid() },
      annotations: WRITE,
    },
    ({ equipment_id }) => run(() => restoreEquipment(db, equipment_id)),
  );

  // ------------------------------------------------------------------------------------------ the shelf
  server.registerTool(
    "list_products",
    {
      title: "List products on the shelf",
      description: `The products the grower uses (nutrients, supplements, pH adjusters, sanitisers, pest control, medium), with the open container and how much is left. ${LEFT} Finished (archived) products only with include_archived. ${AMOUNTS}`,
      inputSchema: { include_archived: z.boolean().optional() },
      annotations: READ,
    },
    ({ include_archived }) =>
      run(async () => listProducts(db, { include_archived: !!include_archived }, await today())),
  );

  server.registerTool(
    "get_product",
    {
      title: "Get product",
      description: `One product with every container it has had and its recent uses. ${LEFT} ${AMOUNTS}`,
      inputSchema: { product_id: z.uuid() },
      annotations: READ,
    },
    ({ product_id }) => run(async () => getProduct(db, product_id, await today())),
  );

  server.registerTool(
    "add_product",
    {
      title: "Add product",
      description: `Put a product on the shelf. size is the open container's size in the product's unit (ml, l, g, kg or pcs). dose_per_l (per litre of water: ml, g or pieces per litre) and dose_by_stage (per growth stage) are optional and only used to prefill amounts. ${AMOUNTS} Find it again with find (kind product).`,
      inputSchema: ProductInputSchema.shape,
      annotations: WRITE,
    },
    (args) => run(async () => createProduct(db, ProductInputSchema.parse(args), await today())),
  );

  server.registerTool(
    "update_product",
    {
      title: "Update product",
      description: `Change a product. size edits the open container; dose_by_stage replaces the whole map; the unit can't change once the product has been used. Fields left out stay as they are. ${AMOUNTS}`,
      inputSchema: { product_id: z.uuid(), ...ProductPatchSchema.shape },
      annotations: WRITE,
    },
    ({ product_id, ...patch }) =>
      run(async () => patchProduct(db, product_id, ProductPatchSchema.parse(patch), await today())),
  );

  server.registerTool(
    "open_new_container",
    {
      title: "Open a new container",
      description: `A new bottle or bag of a product has been opened: % left starts again at 100. Size defaults to the last container's, the day to today. Earlier uses stay with the old container. ${LEFT}`,
      inputSchema: { product_id: z.uuid(), ...ContainerInputSchema.shape },
      annotations: WRITE,
    },
    ({ product_id, ...rest }) =>
      run(async () => openContainer(db, product_id, ContainerInputSchema.parse(rest), await today())),
  );

  server.registerTool(
    "archive_product",
    {
      title: "Finish product",
      description:
        "The product is finished or no longer used: it leaves the shelf and prefills but keeps its history. restore_product puts it back.",
      inputSchema: { product_id: z.uuid() },
      annotations: WRITE,
    },
    ({ product_id }) => run(async () => archiveProduct(db, product_id, await today())),
  );

  server.registerTool(
    "restore_product",
    {
      title: "Put product back on the shelf",
      description: "Bring a finished (archived) product back.",
      inputSchema: { product_id: z.uuid() },
      annotations: WRITE,
    },
    ({ product_id }) => run(async () => restoreProduct(db, product_id, await today())),
  );

  // ------------------------------------------------------------------------------------------ usage
  server.registerTool(
    "log_usage",
    {
      title: "Log a product use",
      description: `Record that an amount of a product was used. On its own: give target_type (${USE_TARGETS.join(", ")}) and target_id. Or add it to an existing care log (maintenance_id) or health treatment (treatment_id): the ids are the part after the colon of history ids maintenance:<id> and treatment:<id>. Then the log keeps its earlier uses and gets this one too, and its own target and time are used (target_*, at and note are ignored). ${AMOUNTS} amount is in that small unit, e.g. 40 for 40 ml.`,
      inputSchema: {
        product_id: z.uuid(),
        amount: z.number().positive().max(100000),
        target_type: z.enum(USE_TARGETS).optional(),
        target_id: z.uuid().optional(),
        maintenance_id: z.uuid().optional(),
        treatment_id: z.uuid().optional(),
        at: z
          .string()
          .max(40)
          .optional()
          .describe("When: the grower's local time YYYY-MM-DDTHH:mm, or ISO 8601 with an offset. Default now."),
        note: z.string().trim().max(500).optional(),
      },
      annotations: WRITE,
    },
    ({ product_id, amount, maintenance_id, treatment_id, at, ...rest }) =>
      run(async () => {
        if (maintenance_id === undefined && treatment_id === undefined)
          return logUse(db, UseLogSchema.parse({ product_id, amount, ...rest, at: await resolveAt(db, config, at) }));
        return appendLogUse(db, { maintenance_id, treatment_id, product_id, amount });
      }),
  );

  server.registerTool(
    "set_log_uses",
    {
      title: "Set the products used on a log",
      description: `Replace every product used on one care log (maintenance_id) or health treatment (treatment_id) with uses, like editing it in the app: lines with the same product and amount stay as they were, [] clears them. The ids are the part after the colon of history ids maintenance:<id> and treatment:<id>. litres (optional) is saved on a care log, e.g. for a fertilize, so the next dose suggestion starts from it; a treatment ignores it. A finished product can stay but can't be added or changed. ${AMOUNTS}`,
      inputSchema: {
        maintenance_id: z.uuid().optional(),
        treatment_id: z.uuid().optional(),
        uses: UsesSchema,
        litres: z.number().positive().max(10000).optional(),
      },
      annotations: WRITE,
    },
    (args) => run(() => setLogUses(db, UseSetSchema.parse(args))),
  );

  server.registerTool(
    "list_uses",
    {
      title: "List product uses",
      description: `What was used on a system, vessel, plant or seed batch, newest first (20 unless limit). ${AMOUNTS}`,
      inputSchema: {
        target_type: z.enum(USE_TARGETS),
        target_id: z.uuid(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ,
    },
    (args) => run(() => listUses(db, args)),
  );

  server.registerTool(
    "suggest_dose",
    {
      title: "Suggest a dose",
      description: `The amounts to prefill on a nutrient log for a system, vessel or plant: the nutrients and supplements used last time, each at its dose for the growth stage × litres, else last time's amount. Give kind, the care kind you'll log (default reservoir_change): a reservoir change or top-up on a plant reads its system, a fertilize or change_water stays on the plant. litres defaults to the reservoir's volume (for fertilize, and change_water without a reservoir volume: the last litres logged, else 1). Items can be empty when there's nothing to go on. Pass the items as uses to log_care. ${AMOUNTS}`,
      inputSchema: {
        scope_type: z.enum(CARE_SCOPES),
        scope_id: z.uuid(),
        litres: z.number().positive().max(10000).optional(),
        kind: DoseQuerySchema.shape.kind,
      },
      annotations: READ,
    },
    ({ scope_type, scope_id, litres, kind }) =>
      run(() => suggestDose(db, { type: scope_type, id: scope_id }, litres, kind)),
  );
}
