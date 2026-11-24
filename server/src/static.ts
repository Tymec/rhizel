import { basename, extname } from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";

/** Hashed build output never changes under the same name. */
const IMMUTABLE = /(^|\/)assets\/|-[A-Za-z0-9_-]{8,}\.(js|css)$/;

function cacheControl(filePath: string): string {
  return IMMUTABLE.test(filePath.replaceAll("\\", "/")) && basename(filePath) !== "sw.js"
    ? "public, max-age=31536000, immutable"
    : "no-cache"; // index.html, sw.js, manifest, icons: always revalidate
}

/**
 * Serves the built web app (web/dist). Unknown non-API paths without a file extension get
 * index.html (SPA routing); /api/* and /mcp/* misses and missing files stay 404s.
 */
export async function registerStatic(app: FastifyInstance, dir: string): Promise<void> {
  await app.register(fastifyStatic, {
    root: dir,
    wildcard: false, // one route per built file; the SPA fallback below handles the rest
    cacheControl: false,
    setHeaders: (reply, filePath) => {
      reply.header("cache-control", cacheControl(filePath));
    },
  });

  app.get("/*", async (req, reply) => {
    const path = req.url.split("?")[0]!;
    const server = ["/api", "/mcp"].some((p) => path === p || path.startsWith(`${p}/`));
    if (server || extname(path) !== "") return reply.callNotFound();
    return reply.sendFile("index.html");
  });
}
