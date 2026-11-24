import { SettingsPatchSchema } from "@hydrocore/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { getSettings, patchSettings } from "./service.js";

export const settingsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/api/settings", async () => getSettings(app.db, app.config));
  app.patch("/api/settings", { schema: { body: SettingsPatchSchema } }, async (req) =>
    app.db.transaction((tx) => patchSettings(tx, app.config, req.body)),
  );
};
