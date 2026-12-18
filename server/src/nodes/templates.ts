import {
  BUILTIN_TEMPLATES,
  PASSIVE_POT_TYPES,
  type PotType,
  type TemplateInput,
  TemplateInputSchema,
  type TemplatePatch,
  type TemplateRef,
  type TemplateView,
} from "@rhizel/shared";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import type { Executor } from "../db/client.js";
import { node, nodeConfig, nodeTemplate } from "../db/schema.js";
import { ConflictError, invalid, isUniqueViolation, NotFoundError } from "../errors.js";
import { publishConfig, wantedReportS } from "./config.js";
import {
  attachedPotType,
  copyChanges,
  isEdited,
  nodeCopy,
  POT_WORDS,
  refColumns,
  resolveTemplate,
  templateCopy,
  templateRowView,
} from "./potView.js";
import type { NodesRuntime } from "./runtime.js";
import { liveNode, nodeRef } from "./service.js";
import { attachedSystems } from "./views.js";

/** One node that uses a template, with what an update would change in its copy (the "Update 2 nodes?" sheet). */
export type TemplateNodeDiff = {
  node_id: string;
  name: string | null;
  /** The node's copy already differed from the template before this change. */
  edited: boolean;
  changes: { field: string; from: string; to: string }[];
};

const BUILTIN_KEYS: readonly string[] = PASSIVE_POT_TYPES;
const NAME_TAKEN = "A template with this name already exists";
const POT_TYPE_IN_USE = "Nodes use this template: its pot type can't change";
const templateRef = (v: TemplateView) => ({ type: "node_template", id: v.id ?? v.key, label: v.name });

/** Nodes using each own template, and each built-in (removed nodes excluded). */
async function nodeCounts(db: Executor): Promise<Map<string, number>> {
  const rows = (await db.execute(sql`
    SELECT coalesce(template_key, template_id::text) AS key, count(*)::int AS n FROM node
    WHERE status <> 'removed' AND (template_key IS NOT NULL OR template_id IS NOT NULL)
    GROUP BY 1`)) as unknown as { key: string; n: number }[];
  return new Map(rows.map((r) => [r.key, r.n]));
}

/** The four built-ins first, then the grower's own by name. */
export async function listTemplates(db: Executor): Promise<TemplateView[]> {
  const [rows, counts] = await Promise.all([
    db.select().from(nodeTemplate).orderBy(sql`lower(${nodeTemplate.name})`, nodeTemplate.id),
    nodeCounts(db),
  ]);
  return [
    ...PASSIVE_POT_TYPES.map((k) => ({ ...BUILTIN_TEMPLATES[k], node_count: counts.get(k) ?? 0 })),
    ...rows.map((r) => templateRowView(r, counts.get(r.id) ?? 0)),
  ];
}

async function ownTemplate(tx: Executor, id: string, lock = false): Promise<typeof nodeTemplate.$inferSelect> {
  if (BUILTIN_KEYS.includes(id)) throw new ConflictError("Built-in templates can't be changed");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundError("No such template");
  const q = tx.select().from(nodeTemplate).where(eq(nodeTemplate.id, id));
  const [r] = await (lock ? q.for("update") : q);
  if (!r) throw new NotFoundError("No such template");
  return r;
}

async function assertNameFree(tx: Executor, name: string, exceptId?: string): Promise<void> {
  const [dup] = await tx
    .select({ id: nodeTemplate.id })
    .from(nodeTemplate)
    .where(
      and(sql`lower(${nodeTemplate.name}) = lower(${name})`, exceptId ? ne(nodeTemplate.id, exceptId) : undefined),
    );
  if (dup) throw new ConflictError(NAME_TAKEN);
}

export async function createTemplate(tx: Executor, input: TemplateInput): Promise<TemplateView> {
  await assertNameFree(tx, input.name);
  try {
    const [row] = await tx
      .insert(nodeTemplate)
      .values({
        name: input.name,
        icon: input.icon,
        potType: input.pot_type,
        ports: input.ports,
        trigger: input.trigger,
        button: input.button,
        reportS: input.report_s,
        light: input.light,
      })
      .returning();
    const view = templateRowView(row!);
    await record(tx, { action: "node_template.create", target: templateRef(view), data: { pot_type: view.pot_type } });
    return view;
  } catch (err) {
    if (isUniqueViolation(err, "node_template_name_uq")) throw new ConflictError(NAME_TAKEN);
    throw err;
  }
}

/**
 * Changes an own template. No node changes: the result says which nodes use it and what an update would change in
 * each one's copy, so the app can offer "apply to nodes using this template".
 */
export async function updateTemplate(
  tx: Executor,
  id: string,
  patch: TemplatePatch,
): Promise<{ template: TemplateView; nodes: TemplateNodeDiff[] }> {
  const row = await ownTemplate(tx, id, true);
  const before = templateRowView(row);
  const merged = TemplateInputSchema.safeParse({
    name: patch.name ?? before.name,
    icon: patch.icon ?? before.icon,
    pot_type: patch.pot_type ?? before.pot_type,
    ports: patch.ports ?? before.ports,
    trigger: patch.trigger ?? before.trigger,
    button: patch.button ?? before.button,
    report_s: patch.report_s ?? before.report_s,
    light: patch.light !== undefined ? patch.light : before.light,
  });
  if (!merged.success) throw invalid(merged.error.issues[0]?.message ?? "Not a valid template", merged.error.issues);
  const next = merged.data;
  // A node's copy was checked against its pot's type: the template's can't move under it.
  if (next.pot_type !== before.pot_type && ((await nodeCounts(tx)).get(id) ?? 0) > 0)
    throw new ConflictError(POT_TYPE_IN_USE);
  if (next.name !== before.name) await assertNameFree(tx, next.name, id);
  try {
    await tx
      .update(nodeTemplate)
      .set({
        name: next.name,
        icon: next.icon,
        potType: next.pot_type,
        ports: next.ports,
        trigger: next.trigger,
        button: next.button,
        reportS: next.report_s,
        light: next.light,
        updatedAt: new Date(),
      })
      .where(eq(nodeTemplate.id, id));
  } catch (err) {
    if (isUniqueViolation(err, "node_template_name_uq")) throw new ConflictError(NAME_TAKEN);
    throw err;
  }
  const after: TemplateView = { ...before, ...next };
  const diff = changes(before, after, ["name", "icon", "pot_type", "ports", "trigger", "button", "report_s", "light"]);
  if (diff) await record(tx, { action: "node_template.update", target: templateRef(after), data: { changes: diff } });

  const users = await tx
    .select()
    .from(node)
    .where(and(eq(node.templateId, id), ne(node.status, "removed")))
    .orderBy(node.createdAt);
  const cfgRows = users.length
    ? await tx
        .select()
        .from(nodeConfig)
        .where(
          inArray(
            nodeConfig.nodeId,
            users.map((u) => u.id),
          ),
        )
    : [];
  const cfgs = new Map(cfgRows.map((c) => [c.nodeId, c]));
  const nodes = users.map((u) => {
    const copy = nodeCopy(u, wantedReportS(u, cfgs.get(u.id)?.desired));
    return {
      node_id: u.id,
      name: u.name,
      edited: isEdited(copy, templateCopy(before)),
      changes: copyChanges(copy, templateCopy(after)),
    };
  });
  return { template: after, nodes };
}

/** Deleting leaves each node with its own copy and no template. */
export async function deleteTemplate(tx: Executor, id: string): Promise<void> {
  const row = await ownTemplate(tx, id, true);
  const view = templateRowView(row);
  const [{ n } = { n: 0 }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(node)
    .where(and(eq(node.templateId, id), ne(node.status, "removed")));
  await tx.delete(nodeTemplate).where(eq(nodeTemplate.id, id));
  await record(tx, { action: "node_template.delete", target: templateRef(view), data: { nodes: n } });
}

/** Refuses a template for another pot type than `potType` (a template only goes on a system of its pot type). */
export function assertFits(template: Pick<TemplateView, "pot_type">, potType: PotType | null): void {
  if (template.pot_type !== potType)
    throw new ConflictError(`This template is for ${POT_WORDS[template.pot_type]} pots`);
}

/**
 * Copies the template's ports, trigger, button, wake interval and status light into each node and sets its
 * reference; bindings stay. All or none: one node on another pot type refuses the whole request.
 */
export async function applyTemplate(
  tx: Executor,
  rt: NodesRuntime,
  nodeIds: string[],
  ref: TemplateRef,
  tz: string,
): Promise<void> {
  const template = await resolveTemplate(tx, ref);
  if (!template) throw new NotFoundError("No such template");
  // In id order: two applies over the same nodes lock them in the same order.
  const ids = [...new Set(nodeIds)].sort();
  const rows = [];
  for (const id of ids) {
    const r = await liveNode(tx, id);
    if (r.power !== "battery") throw new ConflictError("Only battery nodes take a template");
    const potType = await attachedPotType(tx, (await attachedSystems(tx, [id])).get(id)?.id);
    assertFits(template, potType);
    rows.push(r);
  }
  for (const r of rows) {
    await tx
      .update(node)
      .set({
        potPorts: template.ports,
        potTrigger: template.trigger,
        potButton: template.button,
        lightConfig: template.light,
        ...refColumns(ref),
      })
      .where(eq(node.id, r.id));
    await record(tx, {
      action: "node.apply_template",
      target: nodeRef(r),
      data: { template: { key: template.key, name: template.name } },
    });
    await publishConfig(tx, rt, r.id, tz, { reportS: template.report_s });
  }
}
