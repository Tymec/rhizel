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
import { formatMoney, moneyContext } from "../../costs/money.js";
import { listEnergyPrices, listMarketPrices, setEnergyPrice, setMarketPrice } from "../../costs/prices.js";
import { createPurchase, getPurchase, listPurchases, patchPurchase, setPrice } from "../../costs/purchases.js";
import { scopeMoney } from "../../costs/scope.js";
import { costSummary } from "../../costs/summary.js";
import { invalid } from "../../errors.js";
import { patchHarvest } from "../../plants/logs.js";
import { timezoneFor } from "../../settings/service.js";
import type { McpDeps } from "../server.js";
import { run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const MONEY =
  "Amounts you send are in minor units (grosze/cents): 18640 is 186,40 zł. Unit prices (per kWh, per kg, per piece) are plain numbers in the currency, e.g. 0.82.";

/** Money in the app's currency, written the way the grower reads it. */
export function registerCostsTools(server: McpServer, { db, config }: McpDeps): void {
  const today = async () => todayIn(await timezoneFor(db, config));
  /** Formats minor amounts like the app; MCP has no Accept-Language, so the setting, else the process locale. */
  const money = async () => {
    const { currency } = await moneyContext(db, config);
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;
    return (minor: number) => formatMoney(minor, currency, locale);
  };

  server.registerTool(
    "get_costs",
    {
      title: "Get costs",
      description: `What the grow cost: spent, bought, electricity, value grown, by kind and by room, in a date range (preset, default this_month; or from and to as YYYY-MM-DD). With scope_type and scope_id (plant, system, vessel, room or batch) it returns that thing's money card instead: this month, lifetime, parts, and for a plant what it gave back. Amounts come as numbers in minor units and as formatted text in the app's currency.`,
      inputSchema: {
        preset: z.enum(RANGE_PRESETS).optional(),
        from: z.iso.date().optional(),
        to: z.iso.date().optional(),
        scope_type: ScopeQuery.shape.type.optional(),
        scope_id: z.uuid().optional(),
      },
      annotations: READ,
    },
    ({ scope_type, scope_id, ...q }) =>
      run(async () => {
        if ((scope_type === undefined) !== (scope_id === undefined))
          throw invalid("Give scope_type and scope_id together");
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
        const s = await costSummary(db, config, range);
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
      description: `A shop trip: bought_on (YYYY-MM-DD), optional shop and note, and lines [{what, amount_minor, quantity?, link?, split?}]. A line is general spending, or linked to a packet, equipment or plant ({type, id}), or split between targets ({mode, targets:[{type, id}]}); never both. ${MONEY}`,
      inputSchema: PurchaseInputSchema.shape,
      annotations: WRITE,
    },
    (args) => run(() => createPurchase(db, PurchaseInputSchema.parse(args))),
  );

  server.registerTool(
    "update_purchase",
    {
      title: "Update purchase",
      description: `Change a purchase. When lines is given it replaces all the lines (send a line's id to keep it). Fields left out stay as they are. ${MONEY}`,
      inputSchema: { purchase_id: z.uuid(), ...PurchasePatchSchema.shape },
      annotations: WRITE,
    },
    ({ purchase_id, ...patch }) => run(() => patchPurchase(db, purchase_id, PurchasePatchSchema.parse(patch))),
  );

  server.registerTool(
    "set_price",
    {
      title: "Set what a thing cost",
      description: `What a packet, a piece of equipment or a plant cost. amount_minor null removes the price. bought_on defaults to today. ${MONEY}`,
      inputSchema: { type: z.enum(["packet", "equipment", "plant"]), id: z.uuid(), ...PriceInputSchema.shape },
      annotations: WRITE,
    },
    ({ type, id, ...input }) =>
      run(async () => setPrice(db, { type, id }, PriceInputSchema.parse(input), await today(), config.photoDir)),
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
