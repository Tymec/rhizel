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
    if (app.nodes && after.timezone !== before.timezone) await republishAll(app.db, app.nodes, after.timezone);
    // Developer mode runs the simulated nodes; off stops them (they stay until removed).
    if (after.developer_mode !== before.developer_mode)
      await (after.developer_mode ? app.sims.startAll() : app.sims.stopAll());
    return after;
  });
};
