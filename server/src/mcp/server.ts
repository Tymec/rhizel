import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { VERSION } from "@rhizel/shared";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { registerPrompts } from "./prompts.js";
import { registerResources } from "./resources.js";
import { registerConfirmedTools } from "./tools/confirmed.js";
import { registerInventoryTools } from "./tools/inventory.js";
import { registerLeakTestTool } from "./tools/leakTest.js";
import { registerMoreTools } from "./tools/more.js";
import { registerReadTools } from "./tools/read.js";
import { registerWriteTools } from "./tools/write.js";

export type McpDeps = { db: Db; config: Config };

const INSTRUCTIONS = `Rhizel is the grower's plant and hydroponics manager. Use find to turn names into ids, then the other tools.
Write tools take ids only. Never guess an id: when find returns more than one match, ask the grower which one.
Every change you make shows in the app's Activity under this key's name.
Deleting, retiring and ending plants ask the grower in a form from Rhizel; never try to confirm for them.`;

/** One MCP server per session: the tools, resources and prompts (MB design §6.3–6.6). */
export function createMcpServer(deps: McpDeps): McpServer {
  const server = new McpServer({ name: "rhizel", version: VERSION }, { instructions: INSTRUCTIONS });
  registerReadTools(server, deps);
  registerWriteTools(server, deps);
  registerInventoryTools(server, deps);
  registerMoreTools(server, deps);
  registerConfirmedTools(server, deps);
  registerLeakTestTool(server, deps);
  registerResources(server, deps);
  registerPrompts(server);
  return server;
}
