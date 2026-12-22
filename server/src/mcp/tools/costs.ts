import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  CostRangeQuery,
  CustomRangeError,
  EnergyPriceInputSchema,
  HarvestPatchSchema,
  MarketPriceInputSchema,
  PriceInputSchema,
  PurchaseInputSchema,
  PurchasePatchSchema,
  RANGE_PRESETS,
  rangeFor,
  ScopeQuery,
  todayIn,
} from "@rhizel/shared";
import { z } from "zod";
import { moneyFormatter } from "../../costs/money.js";
import { listEnergyPrices, listMarketPrices, setEnergyPrice, setMarketPrice } from "../../costs/prices.js";
import { createPurchase, getPurchase, listPurchases, patchPurchase, priceOf, setPrice } from "../../costs/purchases.js";
import { scopeMoney } from "../../costs/scope.js";
import { costSummary } from "../../costs/summary.js";
import { systemCosts } from "../../costs/system.js";
import { invalid } from "../../errors.js";
import { patchHarvest } from "../../plants/logs.js";
import { timezoneFor } from "../../settings/service.js";
import type { McpDeps } from "../server.js";
import { confirmWithGrower, type Extra, NO_FORMS, NOT_CONFIRMED } from "./confirmed.js";
import { refuse, run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const MONEY =
  "Amounts you send are in minor units (grosze/cents): 18640 is 186,40 zł. Unit prices (per kWh, per kg, per piece) are plain numbers in the currency, e.g. 0.82.";

/** Money in the app's currency, written the way the grower reads it. */
export function registerCostsTools(server: McpServer, { db, config }: McpDeps): void {
  const today = async () => todayIn(await timezoneFor(db, config));
  /** Formats minor amounts like the app; MCP has no Accept-Language, so the process locale. */
  const money = () => moneyFormatter(db, config);
  /** Asks the grower before a write that removes something; null means go ahead. */
  const askFirst = async (extra: Extra, message: string) => {
    const yes = await confirmWithGrower(server, extra, message);
    return yes === "no_forms" ? refuse(NO_FORMS) : yes ? null : refuse(NOT_CONFIRMED);
  };
  /** What the grower was asked about: a purchase's lines and receipts. Checked again after their yes. */
  const shapeOf = async (id: string) => {
    const p = await getPurchase(db, id);
    return JSON.stringify([p.lines.map((l) => [l.id, l.amount_minor]), p.receipts.map((r) => r.id)]);
  };
  const CHANGED = "Not done: the purchase changed while the grower was asked. Look at it again and retry.";

  server.registerTool(
    "get_costs",
    {
      title: "Get costs",
      description: `What the grow cost: spent, bought, electricity, value grown, by kind and by room, in a date range (preset, default this_month; or from and to as YYYY-MM-DD). With room_id, the same figures for that room alone (place says what the whole home spent and what is in no room; purchases carry part_minor, the room's part). With system_id, that system's cost to run in the range, counted as it is used (electricity share, products used, things bought for it), so it is not part of spent and systems don't add up to their room. Systems, vessels and equipment count in the room they are in today, also for past months. With scope_type and scope_id (plant, system, vessel, room or batch) it returns that thing's money card instead: this month, lifetime, parts (all time) and month_parts (this month), each part with its detail (names: the top equipment, products or purchase lines; via: the system or vessel it all came through; batches[].plants: the plants that came out of that batch), passed_on (what went on to plants), equipment (this month's electricity per equipment), and for a plant what it gave back and its badge. Amounts come as numbers in minor units and as formatted text in the app's currency.`,
      inputSchema: {
        preset: z.enum(RANGE_PRESETS).optional(),
        from: z.iso.date().optional(),
        to: z.iso.date().optional(),
        scope_type: ScopeQuery.shape.type.optional(),
        scope_id: z.uuid().optional(),
        room_id: z.uuid().optional(),
        system_id: z.uuid().optional(),
      },
      annotations: READ,
    },
    ({ scope_type, scope_id, room_id, system_id, ...q }) =>
      run(async () => {
        if ((scope_type === undefined) !== (scope_id === undefined))
          throw invalid("Give scope_type and scope_id together");
        if ([scope_id, room_id, system_id].filter((x) => x !== undefined).length > 1)
          throw invalid("Give only one of scope_id, room_id and system_id");
        const t = await today();
        const fmt = await money();
        if (scope_type !== undefined && scope_id !== undefined) {
          const card = await scopeMoney(db, config, { type: scope_type, id: scope_id }, t);
          return {
            ...card,
            formatted: {
              month: fmt(card.month_minor),
              lifetime: fmt(card.lifetime_minor),
              gave_back: fmt(card.gave_back_minor),
            },
          };
        }
        const query = CostRangeQuery.parse(q);
        let range: { from: string | null; to: string };
        try {
          range = query.preset
            ? rangeFor(query.preset, t, query.from && query.to ? { from: query.from, to: query.to } : undefined)
            : query.from || query.to
              ? { from: query.from ?? null, to: query.to ?? t }
              : rangeFor("this_month", t);
        } catch (err) {
          if (err instanceof CustomRangeError) throw invalid(err.message);
          throw err;
        }
        if (system_id !== undefined) {
          const sys = await systemCosts(db, config, system_id, range, t);
          return { ...sys, formatted: { total: fmt(sys.total_minor), grown: fmt(sys.grown_minor) } };
        }
        const s = await costSummary(db, config, range, { room: room_id });
        return {
          ...s,
          formatted: {
            spent: fmt(s.spent_minor),
            bought: fmt(s.bought_minor),
            electricity: fmt(s.electricity_minor),
            grown: fmt(s.grown_minor),
          },
        };
      }),
  );

  server.registerTool(
    "list_purchases",
    {
      title: "List purchases",
      description:
        "Purchases (a shop trip with its lines), newest first, in a date range (preset or from/to; default everything up to today). Each has its total as minor units and formatted.",
      inputSchema: {
        preset: z.enum(RANGE_PRESETS).optional(),
        from: z.iso.date().optional(),
        to: z.iso.date().optional(),
      },
      annotations: READ,
    },
    (q) =>
      run(async () => {
        const query = CostRangeQuery.parse(q);
        const t = await today();
        let range: { from: string | null; to: string };
        try {
          range = query.preset
            ? rangeFor(query.preset, t, query.from && query.to ? { from: query.from, to: query.to } : undefined)
            : { from: query.from ?? null, to: query.to ?? t };
        } catch (err) {
          if (err instanceof CustomRangeError) throw invalid(err.message);
          throw err;
        }
        const fmt = await money();
        return (await listPurchases(db, range)).map((p) => ({ ...p, total: fmt(p.total_minor) }));
      }),
  );

  server.registerTool(
    "get_purchase",
    {
      title: "Get purchase",
      description: "One purchase with its lines, what each is linked to or split between, and its receipts.",
      inputSchema: { purchase_id: z.uuid() },
      annotations: READ,
    },
    ({ purchase_id }) =>
      run(async () => {
        const p = await getPurchase(db, purchase_id);
        const fmt = await money();
        return { ...p, total: fmt(p.total_minor) };
      }),
  );

  server.registerTool(
    "list_energy_prices",
    {
      title: "List electricity prices",
      description:
        "The price per kWh and the day each started. A day's electricity uses the latest price that started on or before it.",
      inputSchema: {},
      annotations: READ,
    },
    () => run(() => listEnergyPrices(db)),
  );

  server.registerTool(
    "list_market_prices",
    {
      title: "List market prices",
      description:
        "A species' market price per kg and/or per piece, and the day each started (species ids from find, kind species). It values harvests.",
      inputSchema: { species_id: z.string() },
      annotations: READ,
    },
    ({ species_id }) => run(() => listMarketPrices(db, species_id)),
  );

  server.registerTool(
    "add_purchase",
    {
      title: "Add purchase",
      description: `A shop trip: bought_on (YYYY-MM-DD, not after today), optional shop and note, and lines [{what, amount_minor, quantity?, link?, split?}]. A line is general spending; or linked ({type, id}) to a packet, equipment, a bought plant, or a product (a shelf line: quantity is how many bottles or bags, each opened later with open_new_container); or split between plants, systems, vessels, rooms or batches ({mode, targets:[{type, id, typed?}]}); never both. Split modes: even (typed ignored), percent (typed 0-100, adding up to 100), amount (typed in minor units, adding up to the line's amount_minor), ratio (typed weights, e.g. 2, 1, 1). ${MONEY}`,
      inputSchema: PurchaseInputSchema.shape,
      annotations: WRITE,
    },
    (args) => run(async () => createPurchase(db, PurchaseInputSchema.parse(args), await today())),
  );

  server.registerTool(
    "update_purchase",
    {
      title: "Update purchase",
      description: `Change a purchase. When lines is given it replaces all the lines: a line sent with its id is kept, and any field it leaves out (what, amount_minor, quantity, link, split) stays as it was (null clears link or split); a line without an id is new and needs what and amount_minor; lines left out are removed (the grower is asked first; you can't confirm for them). A line whose bottles are already open can't be removed or relinked, nor its quantity go below them. bought_on can't be after today. ${MONEY}`,
      inputSchema: { purchase_id: z.uuid(), ...PurchasePatchSchema.shape },
      annotations: WRITE,
    },
    ({ purchase_id, ...args }, extra) =>
      run(async () => {
        const patch = PurchasePatchSchema.parse(args);
        if (patch.lines) {
          const kept = new Set(patch.lines.flatMap((l) => (l.id ? [l.id] : [])));
          const p = await getPurchase(db, purchase_id);
          const gone = p.lines.filter((l) => !kept.has(l.id)).map((l) => `“${l.what}”`);
          if (gone.length) {
            const before = await shapeOf(purchase_id);
            const label = p.shop ?? p.bought_on;
            const no = await askFirst(
              extra,
              `Remove ${gone.length === 1 ? "the line" : `${gone.length} lines`} ${gone.join(", ")} from the purchase “${label}”? This can't be undone.`,
            );
            if (no) return no;
            if ((await shapeOf(purchase_id)) !== before) return refuse(CHANGED);
          }
        }
        return patchPurchase(db, purchase_id, patch, await today());
      }),
  );

  server.registerTool(
    "set_price",
    {
      title: "Set what a thing cost",
      description: `What a packet, a piece of equipment or a plant cost. amount_minor null removes the price (the grower is asked first; you can't confirm for them; a purchase left with no lines goes too, with its receipts). bought_on (not after today) defaults to the packet's bought day, the equipment's in-use day or the plant's acquired day, else today; a price on a purchase with other lines keeps that purchase's day and shop (change them with update_purchase). ${MONEY}`,
      inputSchema: { type: z.enum(["packet", "equipment", "plant"]), id: z.uuid(), ...PriceInputSchema.shape },
      annotations: WRITE,
    },
    ({ type, id, ...args }, extra) =>
      run(async () => {
        const input = PriceInputSchema.parse(args);
        const price = input.amount_minor === null ? await priceOf(db, { type, id }) : null;
        if (price) {
          const before = await shapeOf(price.purchase_id);
          const p = await getPurchase(db, price.purchase_id);
          const also =
            p.lines.length > 1
              ? ""
              : p.receipts.length
                ? " Its purchase and receipts go too."
                : " Its purchase goes too.";
          const no = await askFirst(
            extra,
            `Remove the price of this ${type} (${(await money())(price.amount_minor)})?${also} This can't be undone.`,
          );
          if (no) return no;
          const now = await priceOf(db, { type, id });
          if (now?.purchase_id !== price.purchase_id || (await shapeOf(price.purchase_id)) !== before)
            return refuse(CHANGED);
        }
        return setPrice(db, { type, id }, input, await today(), config.photoDir);
      }),
  );

  server.registerTool(
    "set_energy_price",
    {
      title: "Set electricity price",
      description: `The price per kWh from a day (from_on) on. Earlier days keep the price they had. ${MONEY}`,
      inputSchema: EnergyPriceInputSchema.shape,
      annotations: WRITE,
    },
    (args) => run(() => setEnergyPrice(db, EnergyPriceInputSchema.parse(args))),
  );

  server.registerTool(
    "set_market_price",
    {
      title: "Set market price",
      description: `A species' market price from a day (from_on) on, per kg and/or per piece; harvests are valued with it. Species ids from find (kind species). ${MONEY}`,
      inputSchema: { species_id: z.string(), ...MarketPriceInputSchema.shape },
      annotations: WRITE,
    },
    ({ species_id, ...input }) => run(() => setMarketPrice(db, species_id, MarketPriceInputSchema.parse(input))),
  );

  server.registerTool(
    "set_harvest_value",
    {
      title: "Set harvest value",
      description: `What one harvest was worth, overriding the market price. value_minor is in minor units (grosze/cents); null clears it. ${MONEY}`,
      inputSchema: {
        plant_id: z.uuid(),
        harvest_id: z.uuid(),
        value_minor: z.number().int().min(0).nullable(),
      },
      annotations: WRITE,
    },
    ({ plant_id, harvest_id, value_minor }) =>
      run(async () =>
        patchHarvest(
          db,
          plant_id,
          harvest_id,
          HarvestPatchSchema.parse({ value_minor }),
          await timezoneFor(db, config),
        ),
      ),
  );
}
