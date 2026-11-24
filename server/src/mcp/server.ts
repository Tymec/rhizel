import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { VERSION } from "@rhizel/shared";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";

export type McpDeps = { db: Db; config: Config };

const INSTRUCTIONS = `Rhizel is the grower's plant and hydroponics manager. Use find to turn names into ids, then the other tools.
Write tools take ids only. Never guess an id: when find returns more than one match, ask the grower which one.
Every change you make shows in the app's Activity under this key's name.`;

/** One MCP server per session: the tools, resources and prompts (MB design §6.3–6.6). */
export function createMcpServer(_deps: McpDeps): McpServer {
  return new McpServer({ name: "rhizel", version: VERSION }, { instructions: INSTRUCTIONS });
}
