import { ENTITY_ID_RE, NODE_ID_RE } from "./limits.js";

export type TopicKind =
  | "status"
  | "meta"
  | "state"
  | "set"
  | "safety"
  | "event"
  | "job"
  | "config_desired"
  | "config_reported"
  | "cmd"
  | "cmd_result";

export type NodeTopic = { node: string; kind: TopicKind; entity?: string; mover?: string };
export type ParsedTopic = NodeTopic | { server: true };

export const PREFIX = "rhizel";
export const SERVER_STATUS_TOPIC = `${PREFIX}/server/status`;

const SINGLE: Record<string, TopicKind> = {
  status: "status",
  meta: "meta",
  safety: "safety",
  event: "event",
  cmd: "cmd",
  "cmd/result": "cmd_result",
  "config/desired": "config_desired",
  "config/reported": "config_reported",
};

/** A topic under `rhizel/`, or null for anything this protocol doesn't define. */
export function parseTopic(t: string): ParsedTopic | null {
  if (t === SERVER_STATUS_TOPIC) return { server: true };
  const parts = t.split("/");
  if (parts[0] !== PREFIX || parts.length < 3) return null;
  const node = parts[1]!;
  if (!NODE_ID_RE.test(node)) return null;
  const rest = parts.slice(2);
  const single = SINGLE[rest.join("/")];
  if (single) return { node, kind: single };
  if (rest.length === 3 && rest[0] === "e" && ENTITY_ID_RE.test(rest[1]!)) {
    if (rest[2] === "state") return { node, kind: "state", entity: rest[1]! };
    if (rest[2] === "set") return { node, kind: "set", entity: rest[1]! };
  }
  if (rest.length === 2 && rest[0] === "job" && ENTITY_ID_RE.test(rest[1]!))
    return { node, kind: "job", mover: rest[1]! };
  return null;
}

const base = (id: string) => `${PREFIX}/${id}`;
export const topic = {
  status: (id: string) => `${base(id)}/status`,
  meta: (id: string) => `${base(id)}/meta`,
  state: (id: string, entity: string) => `${base(id)}/e/${entity}/state`,
  set: (id: string, entity: string) => `${base(id)}/e/${entity}/set`,
  safety: (id: string) => `${base(id)}/safety`,
  event: (id: string) => `${base(id)}/event`,
  job: (id: string, mover: string) => `${base(id)}/job/${mover}`,
  configDesired: (id: string) => `${base(id)}/config/desired`,
  configReported: (id: string) => `${base(id)}/config/reported`,
  cmd: (id: string) => `${base(id)}/cmd`,
  cmdResult: (id: string) => `${base(id)}/cmd/result`,
};
