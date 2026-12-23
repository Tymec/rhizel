import { randomUUID } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { withActor } from "../activity/context.js";
import { HttpError, NotFoundError } from "../errors.js";
import { authenticateMcp, checkOrigin } from "./auth.js";
import { createMcpServer } from "./server.js";
import type { McpSession } from "./sessions.js";

/**
 * The MCP endpoint (Streamable HTTP), outside /api/: an assistant key, never the session cookie, opens it.
 * Every request runs as the key's assistant, so what the tools change is logged under the key's name.
 */
export async function mcpRoutes(app: FastifyInstance): Promise<void> {
  const sessions = app.mcpSessions;
  // preClose: open SSE streams would otherwise keep the server from closing.
  app.addHook("preClose", async () => sessions.closeAll());

  const open = async (keyId: string): Promise<McpSession> => {
    const server = createMcpServer({
      db: app.db,
      config: app.config,
      nodes: () => app.nodes,
      photoTickets: app.photoTickets,
      bus: app.bus,
      external: () => app.external.ingest,
      cameras: app.cameras,
      timelapse: app.timelapse,
    });
    const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => sessions.add(id, { transport, server, keyId }),
      onsessionclosed: (id) => sessions.forget(id),
    });
    await server.connect(transport);
    return { transport, server, keyId, seen: Date.now(), streams: 0 };
  };

  const handle = async (req: FastifyRequest, reply: FastifyReply) => {
    checkOrigin(req, app.config);
    const key = await authenticateMcp(req, app.db);
    const sid = req.headers["mcp-session-id"];
    let session: McpSession | undefined;
    if (typeof sid === "string") {
      // Unknown, expired or another key's: 404 tells the client to start a new session.
      session = sessions.get(sid, key.id);
      if (!session) throw new NotFoundError("No such MCP session");
    } else if (req.method === "POST" && isInitializeRequest(req.body)) {
      session = await open(key.id);
    } else {
      throw new HttpError(400, "invalid_input", "Start with an initialize request");
    }
    // The SDK writes the response itself; Fastify must not send another.
    reply.hijack();
    if (req.method === "GET" && typeof sid === "string") reply.raw.once("close", sessions.hold(sid));
    await withActor({ type: "assistant", id: key.id, label: key.name }, () =>
      session.transport.handleRequest(req.raw, reply.raw, req.body),
    );
  };

  app.post("/mcp", handle);
  app.get("/mcp", handle);
  app.delete("/mcp", handle);
}
