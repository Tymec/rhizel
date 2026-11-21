import Fastify, { type FastifyInstance } from "fastify";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import { registerErrorHandling } from "./errors.js";

declare module "fastify" {
  interface FastifyInstance {
    config: Config;
    db: Db;
  }
}

export type AppDeps = { db: Db; logger?: boolean };

export async function buildApp(config: Config, deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ trustProxy: config.trustProxy, logger: deps.logger ?? false }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate("config", config);
  app.decorate("db", deps.db);
  registerErrorHandling(app);

  app.get("/api/health", async () => ({ ok: true }));

  await app.ready();
  return app;
}
