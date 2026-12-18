import { isDeepStrictEqual } from "node:util";
import {
  BUILTIN_TEMPLATES,
  type LightState,
  type NodeLightConfig,
  PASSIVE_POT_TYPES,
  type Ports,
  type PotButton,
  type PotNodeView,
  type PotSettings,
  type PotType,
  type TemplateRef,
  type TemplateView,
  type Trigger,
  type WatchState,
  type WatchView,
} from "@rhizel/shared";
import { eq } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { type node, nodeTemplate, system } from "../db/schema.js";
import { wantedReportS } from "./config.js";
import { potWatch } from "./watch.js";

type NodeRow = typeof node.$inferSelect;
type TemplateRow = typeof nodeTemplate.$inferSelect;

/** The settings a node or a template holds, side by side (a node's may be unset: adopted before templates). */
export type PotCopy = {
  ports: Ports | null;
  trigger: Trigger | null;
  button: PotButton | null;
  report_s: number;
  light: NodeLightConfig | null;
};

export const nodeCopy = (r: NodeRow, reportS: number): PotCopy => ({
  ports: r.potPorts,
  trigger: r.potTrigger,
  button: r.potButton as PotButton | null,
  report_s: reportS,
  light: r.lightConfig,
});

export const templateCopy = (t: TemplateView): PotCopy => ({
  ports: t.ports,
  trigger: t.trigger,
  button: t.button,
  report_s: t.report_s,
  light: t.light,
});

/** A template's settings as the plain object a node takes a copy of. */
export const nodeCopyOf = (t: TemplateView): PotSettings => ({
  ports: t.ports,
  trigger: t.trigger,
  button: t.button,
  report_s: t.report_s,
  light: t.light,
});

/** Does the node's own copy differ from its template? */
export const isEdited = (copy: PotCopy, template: PotCopy): boolean => !isDeepStrictEqual(copy, template);

/** Raw values, for the app to put into words: "moisture,soil_temp", "now" / "after_days:2" / "off", seconds. */
const FORMAT: { [K in keyof PotCopy]: (v: PotCopy[K]) => string } = {
  ports: (v) => (v ? `${v.a},${v.b}` : "unset"),
  trigger: (v) => (v === null ? "unset" : v.mode === "after_days" ? `after_days:${v.days}` : v.mode),
  button: (v) => v ?? "unset",
  report_s: (v) => String(v),
  light: (v) => (v === null ? "global" : JSON.stringify(v)),
};

/** The fields in which `from` differs from `to`, as raw values (the "Update 2 nodes?" sheet dresses them in words). */
export function copyChanges(from: PotCopy, to: PotCopy): { field: string; from: string; to: string }[] {
  const out: { field: string; from: string; to: string }[] = [];
  for (const k of Object.keys(FORMAT) as (keyof PotCopy)[]) {
    if (isDeepStrictEqual(from[k], to[k])) continue;
    const f = FORMAT[k] as (v: unknown) => string;
    out.push({ field: k, from: f(from[k]), to: f(to[k]) });
  }
  return out;
}

export function templateRowView(r: TemplateRow, nodeCount = 0): TemplateView {
  return {
    key: r.id,
    builtin: false,
    id: r.id,
    name: r.name,
    icon: r.icon,
    pot_type: r.potType as PotType,
    ports: r.ports,
    trigger: r.trigger,
    button: r.button as PotButton,
    report_s: r.reportS,
    light: r.light,
    node_count: nodeCount,
  };
}

/** The template a reference names; null when it is gone. */
export async function resolveTemplate(db: Executor, ref: TemplateRef): Promise<TemplateView | null> {
  if ("builtin" in ref) return BUILTIN_TEMPLATES[ref.builtin];
  const [r] = await db.select().from(nodeTemplate).where(eq(nodeTemplate.id, ref.id));
  return r ? templateRowView(r) : null;
}

/** The template the node points at now, if any. */
const nodeTemplateRef = (r: Pick<NodeRow, "templateKey" | "templateId">): TemplateRef | null =>
  r.templateKey ? { builtin: r.templateKey as PotType } : r.templateId ? { id: r.templateId } : null;

/** The node columns that hold the template reference (at most one is set). */
export const refColumns = (ref: TemplateRef | null) => ({
  templateKey: ref && "builtin" in ref ? ref.builtin : null,
  templateId: ref && "id" in ref ? ref.id : null,
});

/** "soil", "hydroculture", "Kratky" or "water culture" for the refusal message. */
export const POT_WORDS: Record<PotType, string> = {
  soil_pot: "soil",
  hydroculture: "hydroculture",
  kratky: "Kratky",
  water_culture: "water culture",
};

/** The attached system's pot type, or null when the node isn't on a passive pot. */
export async function attachedPotType(db: Executor, systemId: string | undefined): Promise<PotType | null> {
  if (!systemId) return null;
  const [s] = await db.select({ type: system.type }).from(system).where(eq(system.id, systemId));
  return s && (PASSIVE_POT_TYPES as readonly string[]).includes(s.type) ? (s.type as PotType) : null;
}

/** NodeView.pot: null on a node that isn't a battery pot node. */
export async function potNodeView(
  db: Executor,
  r: NodeRow,
  desired: Record<string, unknown> | null | undefined,
  systemId: string | undefined,
  now: Date,
  /** Every pot's watch state, worked out once for a batch of nodes. */
  watches?: Map<string, WatchView>,
): Promise<PotNodeView | null> {
  if (r.role !== "pot" || r.power !== "battery") return null;
  const potType = await attachedPotType(db, systemId);
  const ref = nodeTemplateRef(r);
  const tpl = ref ? await resolveTemplate(db, ref) : null;
  const edited = tpl ? isEdited(nodeCopy(r, wantedReportS(r, desired)), templateCopy(tpl)) : false;
  let watch: WatchState = { state: "none", reason: null, since: null };
  if (systemId && !potType) watch = { state: "none", reason: "not_pot", since: null };
  else if (systemId) {
    const w = (watches ?? (await potWatch(db, now))).get(systemId);
    if (w && w.node_id === r.id) watch = { state: w.state, reason: w.reason, since: w.since };
  }
  return {
    pot_type: potType,
    template: tpl ? { key: tpl.key, name: tpl.name, edited } : null,
    ports: r.potPorts,
    trigger: r.potTrigger,
    button: r.potButton as PotButton | null,
    watch,
    last_attention: r.lastAttention as LightState | null,
  };
}
