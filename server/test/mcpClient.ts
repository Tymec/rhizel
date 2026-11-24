import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { TestApp } from "./helpers.js";

/** Starts the test app on a port (once) and returns its /mcp URL. */
export async function mcpUrl(t: TestApp): Promise<URL> {
  if (!t.app.server.listening) await t.app.listen({ port: 0, host: "127.0.0.1" });
  const addr = t.app.server.address();
  if (!addr || typeof addr === "string") throw new Error("not listening");
  return new URL(`http://127.0.0.1:${addr.port}/mcp`);
}

/** A real MCP client, as Claude Code would connect, with an assistant key. */
export async function mcpClient(
  t: TestApp,
  token: string,
  opts: { capabilities?: ConstructorParameters<typeof Client>[1] } = {},
): Promise<Client> {
  const client = new Client({ name: "test", version: "1.0.0" }, opts.capabilities);
  const transport = new StreamableHTTPClientTransport(await mcpUrl(t), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

/** A fresh assistant key through the app's own route. */
export async function makeKey(t: TestApp, name = `Key ${Math.random().toString(36).slice(2, 8)}`) {
  const res = await t.app.inject({
    method: "POST",
    url: "/api/keys",
    headers: { cookie: t.cookie },
    payload: { name },
  });
  if (res.statusCode !== 201) throw new Error(`key: ${res.statusCode} ${res.body}`);
  return res.json() as { id: string; name: string; token: string };
}
