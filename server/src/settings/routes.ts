import { AwaySchema, SettingsPatchSchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { republishAll } from "../nodes/config.js";
import { endAway, getSettings, patchSettings, setAway } from "./service.js";

export const settingsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.put("/api/away", { schema: { body: AwaySchema } }, async (req) =>
    app.db.transaction((tx) => setAway(tx, app.config, req.body.until)),
  );
  app.delete("/api/away", async () => app.db.transaction((tx) => endAway(tx, app.config)));
  app.get("/api/settings", async () => getSettings(app.db, app.config));
  app.patch("/api/settings", { schema: { body: SettingsPatchSchema } }, async (req) => {
    const before = await getSettings(app.db, app.config);
    const after = await app.db.transaction((tx) => patchSettings(tx, app.config, req.body));
    // Nodes keep their own clock zone (FW-TIME-01): a new timezone is sent to each.
    // The settings are saved: what follows never turns that into an error. A node that misses its new timezone
    // gets it when the broker is back (nodes/config.ts syncConfigs).
    try {
      const nodeSettingChanged =
        after.timezone !== before.timezone ||
        after.tds_factor !== before.tds_factor ||
        JSON.stringify(after.status_light_quiet) !== JSON.stringify(before.status_light_quiet) ||
        JSON.stringify(after.status_light_colors) !== JSON.stringify(before.status_light_colors);
      if (app.nodes && nodeSettingChanged) await republishAll(app.db, app.nodes, after.timezone);
      // Developer mode runs the simulated nodes; off stops them (they stay until removed).
      if (after.developer_mode !== before.developer_mode)
        await (after.developer_mode ? app.sims.startAll() : app.sims.stopAll());
    } catch (err) {
      req.log.warn({ err: String(err) }, "after saving settings");
    }
    return after;
  });
};
