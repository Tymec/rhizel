import {
  CostRangeQuery,
  CostSummaryQuery,
  CustomRangeError,
  EnergyPriceInputSchema,
  MarketPriceInputSchema,
  PriceInputSchema,
  PurchaseInputSchema,
  PurchasePatchSchema,
  rangeFor,
  ScopeQuery,
  todayIn,
} from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { invalid } from "../errors.js";
import { timezoneFor } from "../settings/service.js";
import { localeFrom } from "./money.js";
import {
  deleteEnergyPrice,
  deleteMarketPrice,
  listEnergyPrices,
  listMarketPrices,
  setEnergyPrice,
  setMarketPrice,
} from "./prices.js";
import {
  createPurchase,
  deletePurchase,
  getPurchase,
  listPurchases,
  patchPurchase,
  priceOf,
  setPrice,
  unopenedLines,
} from "./purchases.js";
import { scopeMoney } from "./scope.js";
import { costSummary } from "./summary.js";
import { systemCosts } from "./system.js";

const IdParams = z.object({ id: z.uuid() });
const SpeciesParams = z.object({ id: z.string() });
const SpeciesPriceParams = z.object({ id: z.string(), priceId: z.uuid() });
const PriceParams = z.object({ type: z.enum(["packet", "equipment", "plant"]), id: z.uuid() });

export const costsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const today = async () => todayIn(await timezoneFor(db, app.config));

  /** A range query: a preset, or from/to; neither gives `fallback`. */
  const rangeOf = (q: CostRangeQuery, t: string, fallback: "all" | "this_month") => {
    const { preset, from, to } = q;
    try {
      return preset
        ? rangeFor(preset, t, from && to ? { from, to } : undefined)
        : from || to
          ? { from: from ?? null, to: to ?? t }
          : rangeFor(fallback, t);
    } catch (err) {
      if (err instanceof CustomRangeError) throw invalid(err.message);
      throw err;
    }
  };

  app.get("/api/purchases", { schema: { querystring: CostRangeQuery } }, async (req) =>
    listPurchases(db, rangeOf(req.query, await today(), "all")),
  );
  app.get("/api/costs/summary", { schema: { querystring: CostSummaryQuery } }, async (req) =>
    costSummary(db, app.config, rangeOf(req.query, await today(), "this_month"), {
      locale: localeFrom(req.headers["accept-language"]),
      room: req.query.room,
    }),
  );
  app.get(
    "/api/costs/system/:id",
    { schema: { params: z.object({ id: z.string().max(100) }), querystring: CostRangeQuery } },
    async (req) => {
      const t = await today();
      return systemCosts(db, app.config, req.params.id, rangeOf(req.query, t, "this_month"), t, {
        locale: localeFrom(req.headers["accept-language"]),
      });
    },
  );
  app.get("/api/costs/scope", { schema: { querystring: ScopeQuery } }, async (req) =>
    scopeMoney(db, app.config, req.query, await today(), { locale: localeFrom(req.headers["accept-language"]) }),
  );
  app.get("/api/purchases/:id", { schema: { params: IdParams } }, async (req) => getPurchase(db, req.params.id));
  app.post("/api/purchases", { schema: { body: PurchaseInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createPurchase(db, req.body, await today())),
  );
  app.patch("/api/purchases/:id", { schema: { params: IdParams, body: PurchasePatchSchema } }, async (req) =>
    patchPurchase(db, req.params.id, req.body, await today()),
  );
  app.delete("/api/purchases/:id", { schema: { params: IdParams } }, async (req) =>
    deletePurchase(db, app.config.photoDir, req.params.id),
  );

  app.put("/api/prices/:type/:id", { schema: { params: PriceParams, body: PriceInputSchema } }, async (req) =>
    setPrice(db, req.params, req.body, await today(), app.config.photoDir),
  );
  app.get("/api/prices/:type/:id", { schema: { params: PriceParams } }, async (req) => ({
    price: await priceOf(db, req.params),
  }));
  app.get("/api/products/:id/unopened", { schema: { params: IdParams } }, async (req) =>
    unopenedLines(db, req.params.id),
  );

  app.get("/api/energy-prices", async () => listEnergyPrices(db));
  app.post("/api/energy-prices", { schema: { body: EnergyPriceInputSchema } }, async (req, reply) =>
    reply.code(201).send(await setEnergyPrice(db, req.body)),
  );
  app.delete("/api/energy-prices/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await deleteEnergyPrice(db, req.params.id);
    reply.code(204).send();
  });
  app.get("/api/species/:id/prices", { schema: { params: SpeciesParams } }, async (req) =>
    listMarketPrices(db, req.params.id),
  );
  app.post(
    "/api/species/:id/prices",
    { schema: { params: SpeciesParams, body: MarketPriceInputSchema } },
    async (req, reply) => reply.code(201).send(await setMarketPrice(db, req.params.id, req.body)),
  );
  app.delete("/api/species/:id/prices/:priceId", { schema: { params: SpeciesPriceParams } }, async (req, reply) => {
    await deleteMarketPrice(db, req.params.id, req.params.priceId);
    reply.code(204).send();
  });
};
