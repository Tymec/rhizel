import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";
import { POSTGRES_IMAGE } from "./image.js";

declare module "vitest" {
  export interface ProvidedContext {
    pgUrl: string;
  }
}

/** One Postgres container for the whole run; each test file gets its own database. */
export default async function setup(project: TestProject) {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  project.provide("pgUrl", container.getConnectionUri());
  return async () => {
    await container.stop();
  };
}
