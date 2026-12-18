import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { LightStateSchema } from "@rhizel/protocol";
import {
  aliasesField,
  BindingInputSchema,
  CHEM_MAX_S,
  CHEM_MIN_S,
  HHMM,
  isRiskyEntity,
  NodeIdSchema,
  POT_BUTTONS,
  PortsSchema,
  QUIET_MODES,
  TDS_FACTOR_MAX,
  TDS_FACTOR_MIN,
  TemplateInputSchema,
  TemplatePatchSchema,
  TemplateRefSchema,
  TriggerSchema,
  WAKE_MAX_S,
  WAKE_MIN_S,
} from "@rhizel/shared";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { clockNow } from "../../clock.js";
import { binding, node } from "../../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../../errors.js";
import { isPushReady, updateNodeBindings } from "../../nodes/adopt.js";
import { listCalibrations } from "../../nodes/calibration.js";
import { identifyNode, testNodeLight } from "../../nodes/light.js";
import { withHeldPublishes } from "../../nodes/runtime.js";
import { attachNode, detachNode, requireRuntime, updateNode } from "../../nodes/service.js";
import { applyTemplate, createTemplate, listTemplates, updateTemplate } from "../../nodes/templates.js";
import { getNode, listNodes } from "../../nodes/views.js";
import { timezoneFor } from "../../settings/service.js";
import type { McpDeps } from "../server.js";
import { confirmWithGrower, NO_FORMS, NOT_CONFIRMED } from "./confirmed.js";
import { refuse, run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

/**
 * Nodes (M2 + M5b): reading them, bindings, config, calibrations, identify & light test.
 * Pairing secrets, global Settings and interactive probe calibration stay in the app.
 */
export function registerNodeTools(server: McpServer, { db, config, nodes }: McpDeps): void {
  const view = (id: string) => getNode(db, config, nodes()?.missingLogins ?? new Set(), id, clockNow());

  server.registerTool(
    "list_nodes",
    {
      title: "List nodes",
      description:
        "The grower's nodes (ESP32 sensor boards): id, name, role (unit = water chemistry on a reservoir, pot = battery node on a pot), simulated, status (waiting = not attached yet, attached), liveness (online, asleep, late, offline), last seen, next wake, battery %, rack_id, has_unbound (new sensors after firmware update), and the system it's on.",
      inputSchema: {},
      annotations: READ,
    },
    () => run(async () => ({ nodes: await listNodes(db, nodes()?.missingLogins ?? new Set(), clockNow()) })),
  );

  server.registerTool(
    "get_node",
    {
      title: "Get node",
      description:
        "One node: liveness, battery (% and volts), firmware, rack, wake/chemistry intervals, TDS factor, status-light config & live state, config sync status, every sensor with its latest value, what it is assigned to (including WS-VER-01b verified_at), latest calibration summary (time, slope_pct, k_factor), recent calibrations, events and bad messages. A battery pot node also has `pot`: its template (and whether its own copy differs), trigger, button, ports, what it watches and its last attention light.",
      inputSchema: { node_id: NodeIdSchema },
      annotations: READ,
    },
    ({ node_id }) => run(() => view(node_id)),
  );

  server.registerTool(
    "list_calibrations",
    {
      title: "List node calibrations",
      description:
        "Calibration history (pH, EC, soil moisture) for a node, newest first: points, slope %, offset mV and K factor.",
      inputSchema: { node_id: NodeIdSchema },
      annotations: READ,
    },
    ({ node_id }) => run(async () => ({ calibrations: await listCalibrations(db, node_id) })),
  );

  server.registerTool(
    "identify_node",
    {
      title: "Identify node (blink light)",
      description:
        "Blink a node's status light for a few seconds (ignoring quiet hours) so the grower can locate the physical box.",
      inputSchema: {
        node_id: NodeIdSchema,
        seconds: z.number().int().min(1).max(60).optional(),
      },
      annotations: WRITE,
    },
    ({ node_id, seconds }) =>
      run(async () => {
        const rt = requireRuntime(nodes());
        return identifyNode(db, rt, node_id, seconds);
      }),
  );

  server.registerTool(
    "test_node_light",
    {
      title: "Test node status light",
      description:
        "Display a status-light state (ok, attention, warn, critical) on the node for a few seconds using the server's configured colour palette.",
      inputSchema: {
        node_id: NodeIdSchema,
        state: LightStateSchema,
        seconds: z.number().int().min(1).max(30).optional(),
      },
      annotations: WRITE,
    },
    ({ node_id, state, seconds }) =>
      run(async () => {
        const rt = requireRuntime(nodes());
        return testNodeLight(db, config, rt, node_id, state, seconds);
      }),
  );

  server.registerTool(
    "attach_node",
    {
      title: "Attach node",
      description:
        "Quick-attach a node to one system: its known sensors are assigned automatically (water sensors to its reservoir). Use update_node_bindings to assign sensors one by one, or to a rack.",
      inputSchema: { node_id: NodeIdSchema, system_id: z.uuid(), name: z.string().trim().min(1).max(60).optional() },
      annotations: WRITE,
    },
    ({ node_id, system_id, name }) =>
      run(async () => {
        const rt = requireRuntime(nodes());
        const tz = await timezoneFor(db, config);
        await withHeldPublishes(db, rt, (tx, held) =>
          attachNode(tx, held, node_id, { system_id, ...(name && { name }) }, tz, {
            simOnAnySystem: config.devSimNodes,
          }),
        );
        return view(node_id);
      }),
  );

  server.registerTool(
    "update_node_bindings",
    {
      title: "Assign node sensors",
      description:
        "Assign each of a node's sensors to a system, reservoir, or rack, and optionally its name and rack. Asks the grower to confirm if replacing or removing existing assignments.",
      inputSchema: {
        node_id: NodeIdSchema,
        name: z.string().trim().min(1).max(60).optional(),
        rack_id: z.uuid().nullable().optional(),
        bindings: z.array(BindingInputSchema),
      },
      annotations: WRITE,
    },
    ({ node_id, name, rack_id, bindings }, extra) =>
      run(async () => {
        const rt = requireRuntime(nodes());
        // Validate node existence & WS-ALR-05 before prompting the grower.
        const [n] = await db.select().from(node).where(eq(node.id, node_id));
        if (!n || n.status === "removed") throw new NotFoundError("No such node");
        const cur = await view(node_id);
        const bindsRisky = bindings.some((b) => {
          const e = cur.entities.find((x) => x.id === b.entity_id);
          return e && !e.gone && isRiskyEntity({ kind: e.kind, class: e.class ?? undefined });
        });
        if (bindsRisky && !(await isPushReady(db, config))) {
          throw new ConflictError(
            "Set up and test an Urgent notification channel first before assigning leak or pump sensors",
          );
        }
        const existing = await db
          .select({
            entityId: binding.entityId,
            targetType: binding.targetType,
            targetId: binding.targetId,
            role: binding.role,
          })
          .from(binding)
          .where(and(eq(binding.nodeId, node_id), isNull(binding.validTo)));
        const wouldOverwrite = existing.some(
          (old) =>
            !bindings.some(
              (b) =>
                b.entity_id === old.entityId &&
                b.target_type === old.targetType &&
                b.target_id === old.targetId &&
                b.role === old.role,
            ),
        );
        if (wouldOverwrite) {
          const ok = await confirmWithGrower(
            server,
            extra,
            `Replace or remove existing sensor assignments on ${node_id}?`,
          );
          if (ok === "no_forms") {
            return refuse("This client does not support confirmation prompts; assign sensors in the app instead.");
          }
          if (ok !== true) {
            return refuse("Cancelled. Existing sensor assignments were not changed.");
          }
        }
        const tz = await timezoneFor(db, config);
        await withHeldPublishes(db, rt, (tx, held) =>
          updateNodeBindings(
            tx,
            held,
            config,
            node_id,
            { bindings, ...(name && { name }), ...(rack_id !== undefined && { rack_id }) },
            tz,
          ),
        );
        return view(node_id);
      }),
  );

  server.registerTool(
    "detach_node",
    {
      title: "Detach node",
      description: "Detach a node from its system; it stays added (waiting) and keeps its history.",
      inputSchema: { node_id: NodeIdSchema },
      annotations: WRITE,
    },
    ({ node_id }) =>
      run(async () => {
        requireRuntime(nodes());
        await db.transaction((tx) => detachNode(tx, node_id));
        return view(node_id);
      }),
  );

  server.registerTool(
    "update_node",
    {
      title: "Update node",
      description: `Rename a node, set a battery node's wake interval (report_s, ${WAKE_MIN_S}–${WAKE_MAX_S} seconds; it applies at the node's next wake), or set a pot node's own settings: pot_trigger (off, now, or after_days 1–14 with the float down), pot_button (what a short press logs: ${POT_BUTTONS.join(", ")}) and pot_ports. apply_template copies a template ({ builtin } or { id }, see list_node_templates) into this node first (ports, trigger, button, wake, light; bindings stay), then the other fields change its copy.`,
      inputSchema: {
        node_id: NodeIdSchema,
        name: z.string().trim().min(1).max(60).optional(),
        report_s: z.number().int().min(WAKE_MIN_S).max(WAKE_MAX_S).optional(),
        pot_trigger: TriggerSchema.optional(),
        pot_button: z.enum(POT_BUTTONS).optional(),
        pot_ports: PortsSchema.optional(),
        apply_template: TemplateRefSchema.optional(),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    ({ node_id, name, report_s, aliases, pot_trigger, pot_button, pot_ports, apply_template }) =>
      run(async () => {
        const rt = requireRuntime(nodes());
        const tz = await timezoneFor(db, config);
        // Published once committed: applyTemplate's config never reaches a node if updateNode then refuses.
        await withHeldPublishes(db, rt, async (tx, held) => {
          if (apply_template) await applyTemplate(tx, held, [node_id], apply_template, tz);
          await updateNode(tx, held, node_id, { name, report_s, aliases, pot_trigger, pot_button, pot_ports }, tz);
        });
        return view(node_id);
      }),
  );

  server.registerTool(
    "update_node_config",
    {
      title: "Update node config",
      description: `Configure per-node settings: chemistry cycle interval (chem_s, ${CHEM_MIN_S}–${CHEM_MAX_S}s), TDS factor (${TDS_FACTOR_MIN}–${TDS_FACTOR_MAX}), rack placement, and status-light enable / quiet-hours override (inherit, off, custom). apply_template_to with template ({ builtin } or { id }) copies a template into those nodes; more than one node asks the grower to confirm first.`,
      inputSchema: {
        node_id: NodeIdSchema,
        rack_id: z.uuid().nullable().optional(),
        chem_s: z.number().int().min(CHEM_MIN_S).max(CHEM_MAX_S).nullable().optional(),
        tds_factor: z.number().min(TDS_FACTOR_MIN).max(TDS_FACTOR_MAX).nullable().optional(),
        light_enabled: z.boolean().optional(),
        quiet_mode: z.enum(QUIET_MODES).optional(),
        quiet_from: HHMM.optional(),
        quiet_to: HHMM.optional(),
        apply_template_to: z.array(NodeIdSchema).min(1).max(50).optional(),
        template: TemplateRefSchema.optional(),
      },
      annotations: WRITE,
    },
    (
      {
        node_id,
        rack_id,
        chem_s,
        tds_factor,
        light_enabled,
        quiet_mode,
        quiet_from,
        quiet_to,
        apply_template_to,
        template,
      },
      extra,
    ) =>
      run(async () => {
        const rt = requireRuntime(nodes());
        const tz = await timezoneFor(db, config);
        if (!apply_template_to !== !template)
          throw new HttpError(400, "invalid_input", "apply_template_to and template go together.");
        const targets = [...new Set(apply_template_to ?? [])];
        if (targets.length > 1) {
          const ok = await confirmWithGrower(
            server,
            extra,
            `Apply the template to ${targets.length} nodes? Each node's ports, trigger, button, wake interval and light are replaced; sensor assignments stay.`,
          );
          if (ok === "no_forms") return refuse(NO_FORMS);
          if (ok !== true) return refuse(NOT_CONFIRMED);
        }
        const cur = await view(node_id);
        const hasLightPatch =
          light_enabled !== undefined || quiet_mode !== undefined || quiet_from !== undefined || quiet_to !== undefined;
        const light_config = hasLightPatch
          ? {
              ...(cur.light_config ?? {}),
              ...(light_enabled !== undefined && { enabled: light_enabled }),
              ...(quiet_mode !== undefined && { quiet_mode }),
              ...(quiet_from !== undefined && { quiet_from }),
              ...(quiet_to !== undefined && { quiet_to }),
            }
          : undefined;
        if (light_config?.quiet_mode === "custom" && (!light_config.quiet_from || !light_config.quiet_to)) {
          throw new HttpError(400, "invalid_input", "Custom quiet hours require both quiet_from and quiet_to (HH:MM).");
        }
        await withHeldPublishes(db, rt, async (tx, held) => {
          if (template) await applyTemplate(tx, held, targets, template, tz);
          await updateNode(tx, held, node_id, { rack_id, chem_s, tds_factor, light_config }, tz);
        });
        return view(node_id);
      }),
  );

  server.registerTool(
    "list_node_templates",
    {
      title: "List node templates",
      description:
        "Saved setups for battery pot nodes: the four built-ins (soil_pot, hydroculture, kratky, water_culture) then the grower's own, each with pot type, ports, trigger, button, wake interval (report_s), status light and how many nodes use it. A template is applied with update_node or update_node_config.",
      inputSchema: {},
      annotations: READ,
    },
    () => run(async () => ({ templates: await listTemplates(db) })),
  );

  server.registerTool(
    "create_node_template",
    {
      title: "Create node template",
      description: `A new own template for a pot type (soil_pot, hydroculture, kratky, water_culture): name (1–40, unique ignoring case), icon, ports (a and b: moisture and soil_temp fit soil; float and water_temp fit the others; or none), trigger, button (${POT_BUTTONS.join(", ")}), report_s (${WAKE_MIN_S}–${WAKE_MAX_S}) and light (null follows the global status-light settings).`,
      inputSchema: TemplateInputSchema.shape,
      annotations: WRITE,
    },
    (args) => run(() => db.transaction((tx) => createTemplate(tx, TemplateInputSchema.parse(args)))),
  );

  server.registerTool(
    "update_node_template",
    {
      title: "Update node template",
      description:
        "Change an own template (a built-in can't be changed). No node changes: the answer lists the nodes that use it with what each one's copy would change, and whether the node was already edited. Apply it to them with update_node_config if the grower wants that.",
      inputSchema: { template_id: z.string().min(1).max(40), ...TemplatePatchSchema.shape },
      annotations: WRITE,
    },
    ({ template_id, ...patch }) =>
      run(async () => {
        const res = await db.transaction((tx) => updateTemplate(tx, template_id, TemplatePatchSchema.parse(patch)));
        return {
          ...res,
          note: "The template changed; no node was changed. Apply it to nodes with update_node_config if wanted.",
        };
      }),
  );
}
