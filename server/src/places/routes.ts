import {
  AreaInputSchema,
  AreaMoveSchema,
  AreaPatchSchema,
  AreaQuerySchema,
  LayoutChangeSchema,
  LeakTestInputSchema,
  LocationInputSchema,
  LocationPatchSchema,
  RackInputSchema,
  RackPatchSchema,
  RackQuerySchema,
  SystemInputSchema,
  SystemPatchSchema,
  SystemQuerySchema,
} from "@rhizel/shared";
import { and, asc, count, eq, ne, type SQL } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { record } from "../activity/record.js";
import { scopeTimeline } from "../care/timeline.js";
import { equipment, location, rack, system } from "../db/schema.js";
import { ConflictError, NotFoundError } from "../errors.js";
import { timezoneFor } from "../settings/service.js";
import { createArea, deleteArea, listAreas, moveToArea, patchArea } from "./areas.js";
import { createRack, patchRack, rackRef, rackView } from "./racks.js";
import { createLocation, deleteLocation, locationView, patchLocation } from "./rooms.js";
import {
  changeLayout,
  createSystem,
  getSystemView,
  patchSystem,
  recordLeakTest,
  retireSystem,
  toViews,
} from "./service.js";

const IdParams = z.object({ id: z.uuid() });

export const placesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  // ------------------------------------------------------------------------------------ locations

  app.get("/api/locations", async () => {
    const rows = await db.select().from(location).orderBy(asc(location.sort), asc(location.name));
    return rows.map(locationView);
  });

  app.get("/api/locations/:id", { schema: { params: IdParams } }, async (req) => {
    const [row] = await db.select().from(location).where(eq(location.id, req.params.id));
    if (!row) throw new NotFoundError("No such room");
    return locationView(row);
  });

  app.post("/api/locations", { schema: { body: LocationInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createLocation(db, req.body)),
  );

  app.patch("/api/locations/:id", { schema: { params: IdParams, body: LocationPatchSchema } }, async (req) =>
    patchLocation(db, req.params.id, req.body),
  );

  app.delete("/api/locations/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await deleteLocation(db, req.params.id);
    return reply.code(204).send();
  });

  // ------------------------------------------------------------------------------------ racks

  app.get("/api/racks", { schema: { querystring: RackQuerySchema } }, async (req) => {
    const where = req.query.location_id ? eq(rack.locationId, req.query.location_id) : undefined;
    const rows = await db.select().from(rack).where(where).orderBy(asc(rack.name));
    return rows.map(rackView);
  });

  app.post("/api/racks", { schema: { body: RackInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createRack(db, req.body)),
  );

  app.patch("/api/racks/:id", { schema: { params: IdParams, body: RackPatchSchema } }, async (req) =>
    patchRack(db, req.params.id, req.body),
  );

  app.delete("/api/racks/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await db.transaction(async (tx) => {
      const [row] = await tx.select().from(rack).where(eq(rack.id, req.params.id)).for("update");
      if (!row) throw new NotFoundError("No such rack");
      // Retired systems keep their rack_id, so they count too.
      const [systems] = await tx.select({ n: count() }).from(system).where(eq(system.rackId, row.id));
      if (systems!.n > 0) throw new ConflictError("Move the systems out of this rack first (retired ones too)");
      // Equipment stays in the room, just off the rack.
      await tx.update(equipment).set({ rackId: null }).where(eq(equipment.rackId, row.id));
      await tx.delete(rack).where(eq(rack.id, row.id));
      await record(tx, { action: "rack.delete", target: rackRef(row), placeId: row.locationId });
    });
    return reply.code(204).send();
  });

  // ------------------------------------------------------------------------------------ areas

  app.get("/api/areas", { schema: { querystring: AreaQuerySchema } }, async (req) => listAreas(db, req.query));

  app.post("/api/areas", { schema: { body: AreaInputSchema } }, async (req, reply) =>
    reply.code(201).send(await createArea(db, req.body)),
  );

  app.post("/api/areas/move", { schema: { body: AreaMoveSchema } }, async (req) => moveToArea(db, req.body));

  app.patch("/api/areas/:id", { schema: { params: IdParams, body: AreaPatchSchema } }, async (req) =>
    patchArea(db, req.params.id, req.body),
  );

  app.delete("/api/areas/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await deleteArea(db, req.params.id);
    return reply.code(204).send();
  });

  // ------------------------------------------------------------------------------------ systems

  app.get("/api/systems", { schema: { querystring: SystemQuerySchema } }, async (req) => {
    const filters: SQL[] = [];
    if (req.query.location_id) filters.push(eq(system.locationId, req.query.location_id));
    if (req.query.rack_id) filters.push(eq(system.rackId, req.query.rack_id));
    if (req.query.include_retired !== "true") filters.push(ne(system.status, "retired"));
    const rows = await db
      .select()
      .from(system)
      .where(and(...filters))
      .orderBy(asc(system.name), asc(system.createdAt));
    return toViews(db, rows);
  });

  app.get("/api/systems/:id", { schema: { params: IdParams } }, async (req) => getSystemView(db, req.params.id));

  app.post("/api/systems", { schema: { body: SystemInputSchema } }, async (req, reply) => {
    return reply.code(201).send(await createSystem(db, req.body));
  });

  app.patch("/api/systems/:id", { schema: { params: IdParams, body: SystemPatchSchema } }, async (req) =>
    patchSystem(db, req.params.id, req.body),
  );

  app.put("/api/systems/:id/layout", { schema: { params: IdParams, body: LayoutChangeSchema } }, async (req) =>
    changeLayout(db, req.params.id, req.body.layout),
  );

  app.get("/api/systems/:id/timeline", { schema: { params: IdParams } }, async (req) =>
    scopeTimeline(db, "system", req.params.id, await timezoneFor(db, app.config)),
  );
  app.post("/api/systems/:id/leak-test", { schema: { params: IdParams, body: LeakTestInputSchema } }, async (req) =>
    recordLeakTest(db, req.params.id, req.body),
  );

  app.post("/api/systems/:id/retire", { schema: { params: IdParams } }, async (req) => retireSystem(db, req.params.id));
};
