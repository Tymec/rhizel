import {
  AffectsQuerySchema,
  ContainerInputSchema,
  ContainerPriceSchema,
  DoseQuerySchema,
  EquipmentInputSchema,
  EquipmentPatchSchema,
  EquipmentQuerySchema,
  ProductInputSchema,
  ProductPatchSchema,
  ProductQuerySchema,
  PutOnHeatSchema,
  todayIn,
  UseLogSchema,
  UseQuerySchema,
  UseSetSchema,
  WarmsSchema,
} from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { timezoneFor } from "../settings/service.js";
import { equipmentDetail } from "./detail.js";
import { suggestDose } from "./dose.js";
import {
  createEquipment,
  deleteEquipment,
  listEquipment,
  patchEquipment,
  restoreEquipment,
  retireEquipment,
} from "./equipment.js";
import { getWarms, moveHeat, putOnHeat, takeOffHeat, trayHeat } from "./heat.js";
import {
  archiveProduct,
  createProduct,
  deleteProduct,
  getProduct,
  listProducts,
  openContainer,
  patchProduct,
  restoreProduct,
  setContainerPrice,
} from "./products.js";
import { affectsOf } from "./reach.js";
import { deleteUse, listUses, logUse, setLogUses } from "./uses.js";

const IdParams = z.object({ id: z.uuid() });
const ContainerParams = z.object({ id: z.uuid(), cid: z.uuid() });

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
  app.patch(
    "/api/products/:id/containers/:cid",
    { schema: { params: ContainerParams, body: ContainerPriceSchema } },
    async (req) => setContainerPrice(db, req.params.id, req.params.cid, req.body, await today()),
  );
  app.post("/api/products/:id/archive", { schema: { params: IdParams } }, async (req) =>
    archiveProduct(db, req.params.id, await today()),
  );
  app.post("/api/products/:id/restore", { schema: { params: IdParams } }, async (req) =>
    restoreProduct(db, req.params.id, await today()),
  );
  app.delete("/api/products/:id", { schema: { params: IdParams } }, async (req) =>
    deleteProduct(db, app.config.photoDir, req.params.id),
  );

  app.get("/api/affects", { schema: { querystring: AffectsQuerySchema } }, async (req) => affectsOf(db, req.query));
  app.get("/api/equipment/:id", { schema: { params: IdParams } }, async (req) =>
    equipmentDetail(db, app.config, req.params.id),
  );
  app.get("/api/equipment", { schema: { querystring: EquipmentQuerySchema } }, async (req) =>
    listEquipment(db, { ...req.query, include_retired: req.query.include_retired === "true" }),
  );
  app.post("/api/equipment", { schema: { body: EquipmentInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createEquipment(db, req.body, await today())),
  );
  app.patch("/api/equipment/:id", { schema: { params: IdParams, body: EquipmentPatchSchema } }, async (req) =>
    patchEquipment(db, req.params.id, req.body),
  );
  app.get("/api/equipment/:id/warms", { schema: { params: IdParams } }, async (req) => getWarms(db, req.params.id));
  app.put("/api/equipment/:id/warms", { schema: { params: IdParams, body: WarmsSchema } }, async (req) =>
    moveHeat(db, req.params.id, "only", req.body.places, req.body.was),
  );
  app.get("/api/vessels/:id/heat", { schema: { params: IdParams } }, async (req) => trayHeat(db, req.params.id));
  app.post("/api/vessels/:id/heat", { schema: { params: IdParams, body: PutOnHeatSchema } }, async (req) =>
    putOnHeat(db, req.params.id, req.body),
  );
  app.delete("/api/vessels/:id/heat", { schema: { params: IdParams } }, async (req) => takeOffHeat(db, req.params.id));
  app.post("/api/equipment/:id/retire", { schema: { params: IdParams } }, async (req) =>
    retireEquipment(db, req.params.id),
  );
  app.post("/api/equipment/:id/restore", { schema: { params: IdParams } }, async (req) =>
    restoreEquipment(db, req.params.id),
  );
  app.delete("/api/equipment/:id", { schema: { params: IdParams } }, async (req) =>
    deleteEquipment(db, app.config.photoDir, req.params.id),
  );

  app.get("/api/uses", { schema: { querystring: UseQuerySchema } }, async (req) => listUses(db, req.query));
  app.put("/api/uses", { schema: { body: UseSetSchema } }, async (req) => setLogUses(db, req.body));
  app.post("/api/uses", { schema: { body: UseLogSchema } }, async (req, reply) =>
    reply.code(201).send(await logUse(db, req.body)),
  );
  app.delete("/api/uses/:id", { schema: { params: IdParams } }, async (req) => deleteUse(db, req.params.id));

  app.get("/api/dose", { schema: { querystring: DoseQuerySchema } }, async (req) =>
    suggestDose(db, { type: req.query.scope_type, id: req.query.scope_id }, req.query.litres, req.query.kind),
  );
};
