import {
  LayoutChangeSchema,
  LeakTestInputSchema,
  type Location,
  LocationInputSchema,
  LocationPatchSchema,
  type Rack,
  RackInputSchema,
  RackPatchSchema,
  RackQuerySchema,
  SystemInputSchema,
  SystemPatchSchema,
  SystemQuerySchema,
} from "@hydrocore/shared";
import { and, asc, count, eq, ne, type SQL, sql } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { changes, record } from "../activity/record.js";
import { scopeTimeline } from "../care/timeline.js";
import { location, rack, system, vessel } from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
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

const roomRef = (r: { id: string; name: string }) => ({ type: "location", id: r.id, label: r.name });
const rackRef = (r: { id: string; name: string }) => ({ type: "rack", id: r.id, label: r.name });

const locationView = (r: typeof location.$inferSelect): Location => ({
  id: r.id,
  name: r.name,
  sort: r.sort,
  notes: r.notes,
  created_at: r.createdAt.toISOString(),
});

const rackView = (r: typeof rack.$inferSelect): Rack => ({
  id: r.id,
  location_id: r.locationId,
  name: r.name,
  dims_cm: (r.dimsCm as Rack["dims_cm"]) ?? null,
  created_at: r.createdAt.toISOString(),
});

export const placesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  const locationExists = async (id: string) => {
    const [row] = await db.select({ id: location.id }).from(location).where(eq(location.id, id));
    if (!row) throw new HttpError(400, "invalid_input", "Unknown room");
  };

  // ------------------------------------------------------------------------------------ locations

  /** Room names are unique ignoring case (names arrive trimmed). */
  const roomNameFree = async (name: string, exceptId?: string) => {
    const same = sql`lower(${location.name}) = lower(${name})`;
    const [row] = await db
      .select({ id: location.id })
      .from(location)
      .where(exceptId ? and(same, ne(location.id, exceptId)) : same);
    if (row) throw new ConflictError(`There's already a room called “${name}”`);
  };

  app.get("/api/locations", async () => {
    const rows = await db.select().from(location).orderBy(asc(location.sort), asc(location.name));
    return rows.map(locationView);
  });

  app.get("/api/locations/:id", { schema: { params: IdParams } }, async (req) => {
    const [row] = await db.select().from(location).where(eq(location.id, req.params.id));
    if (!row) throw new NotFoundError("No such room");
    return locationView(row);
  });

  app.post("/api/locations", { schema: { body: LocationInputSchema } }, async (req, reply) => {
    await roomNameFree(req.body.name);
    const row = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(location)
        .values({ name: req.body.name, sort: req.body.sort ?? 0, notes: req.body.notes ?? null })
        .returning();
      await record(tx, { action: "location.create", target: roomRef(row!), placeId: row!.id });
      return row!;
    });
    return reply.code(201).send(locationView(row));
  });

  app.patch("/api/locations/:id", { schema: { params: IdParams, body: LocationPatchSchema } }, async (req) => {
    if (req.body.name !== undefined) await roomNameFree(req.body.name, req.params.id);
    return db.transaction(async (tx) => {
      const [old] = await tx.select().from(location).where(eq(location.id, req.params.id)).for("update");
      if (!old) throw new NotFoundError("No such room");
      // Drizzle refuses an empty SET, so an empty body is a plain read.
      if (Object.keys(req.body).length === 0) return locationView(old);
      const [row] = await tx.update(location).set(req.body).where(eq(location.id, old.id)).returning();
      const diff = changes(old, row!, ["name", "sort", "notes"]);
      if (diff)
        await record(tx, {
          action: "location.update",
          target: roomRef(row!),
          placeId: row!.id,
          data: { changes: diff },
        });
      return locationView(row!);
    });
  });

  app.delete("/api/locations/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await db.transaction(async (tx) => {
      const [row] = await tx.select().from(location).where(eq(location.id, req.params.id)).for("update");
      if (!row) throw new NotFoundError("No such room");
      const [racks] = await tx.select({ n: count() }).from(rack).where(eq(rack.locationId, row.id));
      const [systems] = await tx.select({ n: count() }).from(system).where(eq(system.locationId, row.id));
      // Archived vessels count too: they keep their history.
      const [vessels] = await tx.select({ n: count() }).from(vessel).where(eq(vessel.locationId, row.id));
      if (racks!.n > 0 || systems!.n > 0 || vessels!.n > 0) {
        throw new ConflictError(
          "This room still has racks, systems or vessels (retired and archived ones count too), so it can't be deleted",
        );
      }
      await tx.delete(location).where(eq(location.id, row.id));
      await record(tx, { action: "location.delete", target: roomRef(row), placeId: row.id });
    });
    return reply.code(204).send();
  });

  // ------------------------------------------------------------------------------------ racks

  app.get("/api/racks", { schema: { querystring: RackQuerySchema } }, async (req) => {
    const where = req.query.location_id ? eq(rack.locationId, req.query.location_id) : undefined;
    const rows = await db.select().from(rack).where(where).orderBy(asc(rack.name));
    return rows.map(rackView);
  });

  app.post("/api/racks", { schema: { body: RackInputSchema } }, async (req, reply) => {
    await locationExists(req.body.location_id);
    const row = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(rack)
        .values({ locationId: req.body.location_id, name: req.body.name, dimsCm: req.body.dims_cm ?? null })
        .returning();
      await record(tx, { action: "rack.create", target: rackRef(row!), placeId: row!.locationId });
      return row!;
    });
    return reply.code(201).send(rackView(row));
  });

  app.patch("/api/racks/:id", { schema: { params: IdParams, body: RackPatchSchema } }, async (req) => {
    return db.transaction(async (tx) => {
      const [old] = await tx.select().from(rack).where(eq(rack.id, req.params.id)).for("update");
      if (!old) throw new NotFoundError("No such rack");
      const { location_id, name, dims_cm } = req.body;
      if (location_id && location_id !== old.locationId) {
        await locationExists(location_id);
        // Every system in the rack moves with it, retired ones included.
        await tx.update(system).set({ locationId: location_id }).where(eq(system.rackId, old.id));
      }
      const [row] = await tx
        .update(rack)
        .set({
          locationId: location_id ?? old.locationId,
          name: name ?? old.name,
          dimsCm: dims_cm !== undefined ? dims_cm : old.dimsCm,
        })
        .where(eq(rack.id, old.id))
        .returning();
      const diff = changes(rackView(old), rackView(row!), ["name", "location_id", "dims_cm"]);
      if (diff)
        await record(tx, {
          action: "rack.update",
          target: rackRef(row!),
          placeId: row!.locationId,
          data: { changes: diff },
        });
      return rackView(row!);
    });
  });

  app.delete("/api/racks/:id", { schema: { params: IdParams } }, async (req, reply) => {
    await db.transaction(async (tx) => {
      const [row] = await tx.select().from(rack).where(eq(rack.id, req.params.id)).for("update");
      if (!row) throw new NotFoundError("No such rack");
      // Retired systems keep their rack_id, so they count too.
      const [systems] = await tx.select({ n: count() }).from(system).where(eq(system.rackId, row.id));
      if (systems!.n > 0) throw new ConflictError("Move the systems out of this rack first (retired ones too)");
      await tx.delete(rack).where(eq(rack.id, row.id));
      await record(tx, { action: "rack.delete", target: rackRef(row), placeId: row.locationId });
    });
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
    scopeTimeline(db, "system", req.params.id),
  );
  app.post("/api/systems/:id/leak-test", { schema: { params: IdParams, body: LeakTestInputSchema } }, async (req) =>
    recordLeakTest(db, req.params.id, req.body),
  );

  app.post("/api/systems/:id/retire", { schema: { params: IdParams } }, async (req) => retireSystem(db, req.params.id));
};
