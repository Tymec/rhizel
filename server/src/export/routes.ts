import { localClock } from "@hydrocore/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { NotFoundError } from "../errors.js";
import { timezoneFor } from "../settings/service.js";
import { EXPORT_TABLES, type ExportTable, exportAll, exportRows, toCsv } from "./service.js";

/** Too nested for a spreadsheet; in the JSON export only. */
const JSON_ONLY = new Set(["activity"]);

export const exportRoutes: FastifyPluginAsyncZod = async (app) => {
  const day = async () => localClock(new Date(), await timezoneFor(app.db, app.config)).date;

  app.get("/api/export.json", async (_req, reply) =>
    reply
      .header("content-disposition", `attachment; filename="hydro-core-${await day()}.json"`)
      .send(await exportAll(app.db, app.config)),
  );
  app.get(
    "/api/export/:table.csv",
    { schema: { params: z.object({ table: z.string().max(40) }) } },
    async (req, reply) => {
      const name = req.params.table;
      if (!Object.hasOwn(EXPORT_TABLES, name) || JSON_ONLY.has(name)) throw new NotFoundError("No such table");
      const { columns, rows } = await exportRows(app.db, app.config, name as ExportTable);
      return reply
        .type("text/csv; charset=utf-8")
        .header("content-disposition", `attachment; filename="hydro-core-${name}-${await day()}.csv"`)
        .send(toCsv(columns, rows));
    },
  );
};
