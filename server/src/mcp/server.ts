import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Cameras } from "../cameras/service.js";
import type { Timelapse } from "../cameras/timelapse.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import type { EventBus } from "../events/bus.js";
import type { ExternalIngest } from "../external/ingest.js";
import type { NodesRuntime } from "../nodes/runtime.js";
import type { PhotoTickets } from "./photoTickets.js";
import { registerPrompts } from "./prompts.js";
import { addReasons } from "./reasons.js";
import { registerResources } from "./resources.js";
import { registerAreaTools } from "./tools/areas.js";
import { registerConfirmedTools } from "./tools/confirmed.js";
import { registerCostsTools } from "./tools/costs.js";
import { registerExternalTools } from "./tools/external.js";
import { registerFeedbackTools } from "./tools/feedback.js";
import { registerGearTools } from "./tools/gear.js";
import { registerGuideTools } from "./tools/guides.js";
import { registerInventoryTools } from "./tools/inventory.js";
import { registerLeakTestTool } from "./tools/leakTest.js";
import { registerMoreTools } from "./tools/more.js";
import { registerNodeTools } from "./tools/nodes.js";
import { registerPacketTools } from "./tools/packets.js";
import { registerPhotoTools } from "./tools/photos.js";
import { registerReadTools } from "./tools/read.js";
import { registerSafetyTools } from "./tools/safety.js";
import { registerSensorTools } from "./tools/sensors.js";
import { registerWishTools } from "./tools/wishes.js";
import { registerWriteTools } from "./tools/write.js";

/**
 * `nodes`: the broker connection, when there is one (node tools need it to change anything). `photoTickets`: the
 * one-time upload links add_photo hands out. `external`: the connection that reads external devices (MQ), for
 * test_external_topic. `cameras` and `timelapse`: pictures only, for save_camera_picture and list_photos.
 */
export type McpDeps = {
  db: Db;
  config: Config;
  nodes: () => NodesRuntime | null;
  photoTickets: PhotoTickets;
  bus?: EventBus;
  external?: () => ExternalIngest | null;
  cameras: Cameras;
  timelapse: Timelapse;
};

const INSTRUCTIONS = `Rhizel is the grower's plant and hydroponics manager. Use find to turn names into ids, then the other tools.
Write tools take ids only. Never guess an id: when find returns more than one match, ask the grower which one.
Seed batches are sown from the grower's seed packets: find the packet (kind packet) or add it first, then sow_batch.
Every change you make shows in the app's Activity under this key's name.
Always send reason on a tool that changes something: one short sentence, for the grower, on why (e.g. what they asked for or what you saw).
Deleting, retiring and ending plants ask the grower in a form from Rhizel; never try to confirm for them.
Something changed by mistake? undo takes back a change of the last 7 days (added, moved or ended plants, a stage, a batch's count, a graduation): get its entry id from recent_activity, history or get_batch. The grower confirms.
The grower's wishlist holds plants and seeds they want. When they get one, add the packet or plants with wish_id, which marks it got.
Care guides hold advice for a plant, kind, place or thing: before advising on a plant, read the guides that reach it (list_guides, get_guide) and say which one you used. Write or change one without asking first, and send reason.
Feedback is the developer's notes on the app itself (list_feedback, get_feedback with its picture, mark_feedback_fixed); it isn't in Activity.
Products on the shelf and equipment are found with find; amounts used are in ml, g or pieces.
A room can have areas (a shelf, a windowsill); systems and vessels stand in one, plants follow them.
Equipment, hand tools included (kind tool: a pH pen, a meter), has care like plants: scope_type equipment in get_care, add_care_rule, log_care and add_reminder, with clean, check, calibrate or custom kinds.
Things can have other names (aliases): find matches them and names the one it matched in matched; create and update tools take aliases (the whole list).
Vessels, systems, batches and plants a heater in their room warms show heated (get_vessel, get_system, get_batch, get_plant, list_places).
A heat mat moves from tray to tray with move_heat. get_batch says if a batch was on heat until it sprouted, get_species how its batches did with and without. Completing a Take off heat task takes its tray off the mat.
Light readings (lux) and heater probe temperatures are logged with log_env_reading; get_plant says if a plant's light is in range.
Money is in the app's currency; amounts you send are in minor units (grosze/cents).
add_photo attaches a photo file from the grower's computer: run the curl command it gives in your shell; the image never goes through you.
A camera is equipment (kind camera): list_equipment shows what it looks at, its state and its last picture time, and save_camera_picture keeps a fresh picture as a photo. Its address, login, options and timelapse are set only in the app.
A sprout stays part of its seed batch (record_batch_counts) until it moves to its own pot or system: never graduate_seedlings one that is still in the batch's tray. If one was graduated too early, undo_graduation puts it back.
A battery pot node sits on one pot: get_node shows its pot settings (template, trigger, button, ports). Templates are saved setups (list_node_templates, create_node_template, update_node_template, delete_node_template); apply one with update_node or update_node_config. A soil-pot plant's get_plant shows its pot's newest soil_moisture reading, its dry_level and, once the app has learned a new one, a suggestion to answer with answer_dry_level_suggestion.
External devices are sensors and plugs on the grower's own MQTT broker (list_external_devices, test_external_topic, add_external_device, update_external_device, delete_external_device): their values show on places and equipment with source device and stale, inform charts, light and costs, and are never a safety input. Broker logins are set up in the app.`;

/** One MCP server per session: the tools, resources and prompts (MB design §6.3–6.6). */
export function createMcpServer(deps: McpDeps): McpServer {
  const server = new McpServer({ name: "rhizel", version: deps.config.build.version }, { instructions: INSTRUCTIONS });
  // Before the tools: they are all registered through it.
  addReasons(server);
  registerReadTools(server, deps);
  registerWriteTools(server, deps);
  registerInventoryTools(server, deps);
  registerMoreTools(server, deps);
  registerAreaTools(server, deps);
  registerPacketTools(server, deps);
  registerNodeTools(server, deps);
  registerConfirmedTools(server, deps);
  registerLeakTestTool(server, deps);
  registerWishTools(server, deps);
  registerGuideTools(server, deps);
  registerFeedbackTools(server, deps);
  registerGearTools(server, deps);
  registerCostsTools(server, deps);
  registerExternalTools(server, deps);
  registerPhotoTools(server, deps);
  registerSensorTools(server, deps);
  registerSafetyTools(server, deps);
  registerResources(server, deps);
  registerPrompts(server);
  return server;
}
