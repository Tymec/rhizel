import { ApplyTemplateSchema, TemplateInputSchema, TemplatePatchSchema } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { clockNow } from "../clock.js";
import { timezoneFor } from "../settings/service.js";
import { withHeldPublishes } from "./runtime.js";
import { requireRuntime } from "./service.js";
import { applyTemplate, createTemplate, deleteTemplate, listTemplates, updateTemplate } from "./templates.js";
import { getNodes } from "./views.js";

/** The id of an own template, or the key of a built-in (which the service refuses to change). */
const Params = z.object({ id: z.string().min(1).max(40) });

/** Settings › Nodes › Templates (MG). Reads work without a broker; applying needs one. */
export const templateRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/api/node-templates", () => listTemplates(app.db));
  app.post("/api/node-templates", { schema: { body: TemplateInputSchema } }, async (req, reply) =>
    reply.code(201).send(await app.db.transaction((tx) => createTemplate(tx, req.body))),
  );
  app.patch("/api/node-templates/:id", { schema: { params: Params, body: TemplatePatchSchema } }, (req) =>
    app.db.transaction((tx) => updateTemplate(tx, req.params.id, req.body)),
  );
  app.delete("/api/node-templates/:id", { schema: { params: Params } }, async (req, reply) => {
    await app.db.transaction((tx) => deleteTemplate(tx, req.params.id));
    return reply.code(204).send();
  });
  app.post("/api/node-templates/apply", { schema: { body: ApplyTemplateSchema } }, async (req) => {
    const rt = requireRuntime(app.nodes);
    const tz = await timezoneFor(app.db, app.config);
    await withHeldPublishes(app.db, rt, (tx, held) =>
      applyTemplate(tx, held, req.body.node_ids, req.body.template, tz),
    );
    const missing = app.nodes?.missingLogins ?? new Set<string>();
    return { nodes: await getNodes(app.db, app.config, missing, req.body.node_ids, clockNow()) };
  });
};
