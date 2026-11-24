import type { FastifyRequest } from "fastify";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { HttpError } from "../errors.js";
import { authenticateKey, type KeyIdentity } from "../keys/service.js";

/**
 * DNS-rebinding guard (MCP transport spec): a browser page on another site can't drive /mcp. Claude Code
 * sends no Origin, so none is fine; one that is sent must be this app's own address.
 */
export function checkOrigin(req: FastifyRequest, config: Config): void {
  const origin = req.headers.origin;
  if (!origin) return;
  const allowed = new Set([new URL(config.publicBaseUrl).origin, `${req.protocol}://${req.headers.host}`]);
  if (!allowed.has(origin)) throw new HttpError(403, "forbidden", "Origin not allowed");
}

/** The assistant key in `Authorization: Bearer …`. A session cookie never counts here. */
export async function authenticateMcp(req: FastifyRequest, db: Db): Promise<KeyIdentity> {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "");
  const key = m ? await authenticateKey(db, m[1]!, "mcp") : null;
  if (!key) throw new HttpError(401, "unauthorized", "Valid assistant key required");
  return key;
}
