import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  CARE_SCOPES,
  ContainerInputSchema,
  ContainerPriceSchema,
  DoseQuerySchema,
  EQUIPMENT_KINDS,
  EquipmentInputSchema,
  EquipmentPatchSchema,
  HEAT_MODES,
  HeatPlaceSchema,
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
import { unopenedLines } from "../../costs/purchases.js";
import { suggestDose } from "../../gear/dose.js";
import { createEquipment, listEquipment, patchEquipment, restoreEquipment } from "../../gear/equipment.js";
import { moveHeat } from "../../gear/heat.js";
import {
  archiveProduct,
  createProduct,
  getProduct,
  listProducts,
  openContainer,
  patchProduct,
  restoreProduct,
  setContainerPrice,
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
        "Equipment (lights, pumps, fans, heaters, cameras) in a room, or reaching one system, vessel or plant now (give target_type and target_id together: picked, through its area, through its system or vessel for a plant, or the whole room; never retired ones). Each has whole_room, serves (its stored scope, areas included), reaches (what that comes to now, by area) and, for lights, beside. State fields when set: level (lights: dim %; fans: speed step, level_max steps), on_at/off_at (lights), setpoint_c (heaters), measured_watts, used_watts (what the cost estimate uses now), latest_probe (heaters: value, time, source hand or device, stale for a device), plug (an external device's watts and on reading placed on it: watts, on, time, stale, device; or null). A camera's reaches is what it looks at, and its camera field says how it is: state (ok, waiting, unreachable, login_refused, login_missing, not_a_picture), error and last_picture_at, and its options, changed only in the app: show_every_s, save_pictures (whether save_camera_picture may keep one), timelapse with timelapse_every_min, keep_days and then_daily (then one a day, or none), in_backups and timelapse_link (the page of a timelapse the camera makes itself); null until its address is set in the app. Active first; retired ones only with include_retired.",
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
      description: `A piece of equipment in a room (room ids from find). kind: ${EQUIPMENT_KINDS.join(", ")}. A camera's picture address and login can only be set by the grower in the app. power: fixed (watts, hours_per_day) or none; fixed is the default (metered is set later with update_equipment, once an external device's watts reading is placed on it). What it reaches: whole_room true (a room fan or heater; not together with serves), or serves: areas (it follows what moves in and out), systems, vessels or plants, all in the same room; a plant pick inside a system, vessel or area already picked is dropped (it would be split twice). Lights only: beside lists things it reaches that sit beside it rather than under it. State, all optional: level and level_max (lights: dim % with level_max 100; fans: speed step of 2-10, or % with 100), on_at and off_at (lights, HH:MM, both or neither; hours_per_day then follows them), setpoint_c (heaters, 5-45), measured_watts (read from a plug meter at the current level; beats the estimate). watts then means full power: setting a first level on equipment that has watts is refused unless the same call sends watts too (say what it uses at full power), so costs don't silently drop.`,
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
        "Change equipment (never a camera's address or login: only the grower sets those, in the app): name, kind, room (location_id), rack, power (fixed or none; none clears watts and hours; metered counts energy from the watts reading an external device places on it, refused without one, and a day it covers less than half falls back to the watts and hours estimate), watts, hours_per_day, in_use_since, notes, or what it reaches: whole_room true clears serves (changing a whole-room light to kind Tool also needs whole_room false); serves (areas, systems, vessels, plants) replaces the whole list (same rule for plants) and turns whole_room off. beside (lights only) replaces the set of things that sit beside it. Moving it to another room clears its rack unless one in that room is given, and drops what it served outside that room (an area becomes what it held, then drops too). Level, on_at/off_at, setpoint_c and measured_watts as in add_equipment (null clears; a kind change drops what the new kind lacks). A first level on equipment that has watts needs watts sent too, as full power. Fields left out stay as they are.",
      inputSchema: { equipment_id: z.uuid(), ...EquipmentPatchSchema.shape },
      annotations: WRITE,
    },
    ({ equipment_id, ...patch }) => run(() => patchEquipment(db, equipment_id, EquipmentPatchSchema.parse(patch))),
  );

  server.registerTool(
    "move_heat",
    {
      title: "Move a heater",
      description:
        "Move a heat mat or other heater: set what it warms from now on (moves can't be back-dated). mode only (the default) makes places the whole list, empty = it warms nothing; add keeps what it warms and adds places; take_off takes only places off it. A place is a vessel (a tray), system or plant in the heater's room. Refused for a heater that warms the whole room. Electricity costs follow the move. Returns what it warms now, since when, with the seed batches in each tray.",
      inputSchema: {
        equipment_id: z.uuid(),
        places: z.array(HeatPlaceSchema).max(50),
        mode: z.enum(HEAT_MODES).optional(),
      },
      annotations: WRITE,
    },
    ({ equipment_id, places, mode }) => run(() => moveHeat(db, equipment_id, mode ?? "only", places)),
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
      description: `Put a product on the shelf. size is the open container's size in the product's unit (ml, l, g, kg or pcs). dose_per_l (per litre of water: ml, g or pieces per litre) and dose_by_stage (per growth stage) are optional and only used to prefill amounts. Its price, optional: price_minor (minor units: adds a one-line purchase for it, bought today) or purchase_line_id (a general line of an earlier purchase, not linked or split: it becomes this product's), not both; neither means no price. ${AMOUNTS} Find it again with find (kind product).`,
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
      description: `A new bottle or bag of a product has been opened: % left starts again at 100. Size defaults to the last container's, the day to today. Earlier uses stay with the old container (a back-dated one takes the uses from its day on). Its price: purchase_line_id (a line from list_unopened), price_minor (minor units: adds a one-line purchase on the day it was opened), or purchase_line_id null for no price (its uses cost nothing); left out, it takes the oldest purchase with one still to open, else no price. ${LEFT}`,
      inputSchema: { product_id: z.uuid(), ...ContainerInputSchema.shape },
      annotations: WRITE,
    },
    ({ product_id, ...rest }) =>
      run(async () => openContainer(db, product_id, ContainerInputSchema.parse(rest), await today())),
  );

  server.registerTool(
    "list_unopened",
    {
      title: "List unopened purchases of a product",
      description:
        "The purchase lines for a product with bottles or bags still to open, oldest first: line_id, the purchase and its day and shop, unit_minor (one container's price, minor units) and left (how many). Pass a line_id to open_new_container or set_container_price.",
      inputSchema: { product_id: z.uuid() },
      annotations: READ,
    },
    ({ product_id }) => run(() => unopenedLines(db, product_id)),
  );

  server.registerTool(
    "set_container_price",
    {
      title: "Set a container's price",
      description:
        "Set or change the price of a product's container (container ids from get_product: container is the open one, containers all of them; each shows its price). Give exactly one: purchase_line_id (a line from list_unopened, or null for no price) or price_minor (minor units: adds a one-line purchase on the day it was opened). Its uses then cost their share of that price.",
      inputSchema: { product_id: z.uuid(), container_id: z.uuid(), ...ContainerPriceSchema.shape },
      annotations: WRITE,
    },
    ({ product_id, container_id, ...rest }) =>
      run(async () => setContainerPrice(db, product_id, container_id, ContainerPriceSchema.parse(rest), await today())),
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
      description: `What was used on a system, vessel, plant, seed batch or equipment, newest first (20 unless limit). ${AMOUNTS}`,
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
