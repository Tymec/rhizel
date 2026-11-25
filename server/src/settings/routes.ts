import { SettingsPatchSchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { republishAll } from "../nodes/config.js";
import { getSettings, patchSettings } from "./service.js";

export const settingsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/api/settings", async () => getSettings(app.db, app.config));
  app.patch("/api/settings", { schema: { body: SettingsPatchSchema } }, async (req) => {
    const before = await getSettings(app.db, app.config);
    const after = await app.db.transaction((tx) => patchSettings(tx, app.config, req.body));
    // Nodes keep their own clock zone (FW-TIME-01): a new timezone is sent to each.
    // The settings are saved: what follows never turns that into an error. A node that misses its new timezone
    // gets it when the broker is back (nodes/config.ts syncConfigs).
    try {
      if (app.nodes && after.timezone !== before.timezone) await republishAll(app.db, app.nodes, after.timezone);
      // Developer mode runs the simulated nodes; off stops them (they stay until removed).
      if (after.developer_mode !== before.developer_mode)
        await (after.developer_mode ? app.sims.startAll() : app.sims.stopAll());
    } catch (err) {
      req.log.warn({ err: String(err) }, "after saving settings");
    }
    return after;
  });
};
