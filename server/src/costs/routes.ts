import {
  CostRangeQuery,
  CustomRangeError,
  PriceInputSchema,
  PurchaseInputSchema,
  PurchasePatchSchema,
  rangeFor,
  todayIn,
} from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { invalid } from "../errors.js";
import { timezoneFor } from "../settings/service.js";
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

const IdParams = z.object({ id: z.uuid() });
const PriceParams = z.object({ type: z.enum(["packet", "equipment", "plant"]), id: z.uuid() });

export const costsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const today = async () => todayIn(await timezoneFor(db, app.config));

  app.get("/api/purchases", { schema: { querystring: CostRangeQuery } }, async (req) => {
    const t = await today();
    const { preset, from, to } = req.query;
    try {
      const range = preset
        ? rangeFor(preset, t, from && to ? { from, to } : undefined)
        : from || to
          ? { from: from ?? null, to: to ?? t }
          : rangeFor("all", t);
      return listPurchases(db, range);
    } catch (err) {
      if (err instanceof CustomRangeError) throw invalid(err.message);
      throw err;
    }
  });
  app.get("/api/purchases/:id", { schema: { params: IdParams } }, async (req) => getPurchase(db, req.params.id));
  app.post("/api/purchases", { schema: { body: PurchaseInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createPurchase(db, req.body)),
  );
  app.patch("/api/purchases/:id", { schema: { params: IdParams, body: PurchasePatchSchema } }, async (req) =>
    patchPurchase(db, req.params.id, req.body),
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
};
