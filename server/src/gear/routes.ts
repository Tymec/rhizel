import {
  ContainerInputSchema,
  ProductInputSchema,
  ProductPatchSchema,
  ProductQuerySchema,
  todayIn,
} from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { timezoneFor } from "../settings/service.js";
import {
  archiveProduct,
  createProduct,
  deleteProduct,
  getProduct,
  listProducts,
  openContainer,
  patchProduct,
  restoreProduct,
} from "./products.js";

const IdParams = z.object({ id: z.uuid() });

export const gearRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const today = async () => todayIn(await timezoneFor(db, app.config));

  app.get("/api/products", { schema: { querystring: ProductQuerySchema } }, async (req) =>
    listProducts(db, { include_archived: req.query.include_archived === "true" }, await today()),
  );
  app.get("/api/products/:id", { schema: { params: IdParams } }, async (req) =>
    getProduct(db, req.params.id, await today()),
  );
  app.post("/api/products", { schema: { body: ProductInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createProduct(db, req.body, await today())),
  );
  app.patch("/api/products/:id", { schema: { params: IdParams, body: ProductPatchSchema } }, async (req) =>
    patchProduct(db, req.params.id, req.body, await today()),
  );
  app.post("/api/products/:id/containers", { schema: { params: IdParams, body: ContainerInputSchema } }, async (req) =>
    openContainer(db, req.params.id, req.body, await today()),
  );
  app.post("/api/products/:id/archive", { schema: { params: IdParams } }, async (req) =>
    archiveProduct(db, req.params.id, await today()),
  );
  app.post("/api/products/:id/restore", { schema: { params: IdParams } }, async (req) =>
    restoreProduct(db, req.params.id, await today()),
  );
  app.delete("/api/products/:id", { schema: { params: IdParams } }, async (req) => deleteProduct(db, req.params.id));
};
