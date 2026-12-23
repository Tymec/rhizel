import { type CareKind, relTime, type TimelineEvent, type TimelineUse } from "@rhizel/shared";
import type { CSSProperties } from "react";
import { formatMoney, useShownCurrency } from "../money";
import { strings } from "../strings";
import { CARE_ICON, useIsToday } from "./care/careWords";
import { Icon, type IconName } from "./icons";
import { Badge } from "./kit";
import { PendingMark } from "./PendingMark";

export const TIMELINE_FILTERS = {
  all: () => true,
  care: (e: TimelineEvent) => e.kind === "maintenance" || e.kind === "reading",
  harvest: (e: TimelineEvent) => e.kind === "harvest",
  health: (e: TimelineEvent) => ["health_issue", "treatment", "health_resolved", "health_score"].includes(e.kind),
  // The graduation row is there only when its batch has notes, and leads to them.
  notes: (e: TimelineEvent) => e.kind === "journal" || e.kind === "graduated",
  photos: (e: TimelineEvent) => e.kind === "photo",
  stages: (e: TimelineEvent) => ["stage", "placement", "ended", "brought_back", "graduated"].includes(e.kind),
} as const;
export type TimelineFilter = keyof typeof TIMELINE_FILTERS;

const ICONS: Record<TimelineEvent["kind"], IconName> = {
  stage: "stage",
  placement: "move",
  journal: "note",
  health_issue: "health",
  treatment: "health",
  health_resolved: "check",
  health_score: "health",
  harvest: "harvest",
  photo: "photo",
  ended: "end",
  brought_back: "back",
  system_log: "places",
  node_event: "node",
  alert: "warn",
  maintenance: "top_up",
  reading: "reading",
  recovery_start: "repot",
  recovery_end: "check",
  graduated: "stage",
};

type D = Record<string, unknown>;
const num = (v: unknown) => (typeof v === "number" ? v : null);

/** One line of plain words for an event. */
export function eventText(e: TimelineEvent): string {
  const d = e.data as D;
  switch (e.kind) {
    case "stage":
      return strings.timeline.stage(strings.stages[d.stage as string] ?? (d.stage as string));
    case "placement": {
      const to = d.to as { type: string; system_name?: string; vessel_name?: string } | null;
      if (!to) return strings.timeline.takenOut;
      return strings.timeline.movedTo((to.type === "vessel" ? to.vessel_name : to.system_name) ?? "");
    }
    case "journal":
      return d.text as string;
    case "health_issue":
      return strings.timeline.healthIssue(d.name as string);
    case "treatment":
      return strings.timeline.treatment(d.what as string);
    case "health_resolved":
      return strings.timeline.resolved(d.name as string);
    case "health_score":
      return strings.timeline.score(d.score as number);
    case "harvest":
      return strings.timeline.harvest(num(d.weight_g), num(d.count));
    case "photo":
      return (d.caption as string | null) || strings.timeline.photo;
    case "ended":
      return strings.timeline.ended(
        strings.plants.endStatus[d.status as keyof typeof strings.plants.endStatus] ?? (d.status as string),
      );
    case "brought_back":
      return strings.timeline.broughtBack;
    case "system_log":
      return strings.timeline.systemLog(
        d.system_name as string,
        strings.timeline.systemKinds[d.kind as string] ?? (d.kind as string),
      );
    case "node_event":
      return strings.timeline.nodeEvent(String(d.node_name ?? d.node_id), String(d.type));
    case "alert":
      return d.change === "opened" ? `Alert: ${String(d.text ?? "")}` : `All clear: ${String(d.text ?? "")}`;
    case "maintenance":
      return strings.timeline.care(d as D);
    case "reading":
      return strings.timeline.reading(num(d.ph), num(d.ec), num(d.water_c));
    case "recovery_start":
      return strings.timeline.recoveryStart(
        strings.timeline.recoveryReasons[d.reason as string] ?? String(d.reason),
        num(d.days) ?? 0,
      );
    case "recovery_end":
      return strings.timeline.recoveryEnd(d.early === true);
    case "graduated":
      return strings.timeline.graduated;
  }
}

/** The seed batch a graduation row links to, null for any other event. */
export const graduatedFrom = (e: TimelineEvent): string | null =>
  e.kind === "graduated" ? (e.data as { batch_id: string }).batch_id : null;

/** "Part A 40 ml · Part B 40 ml" on care entries and treatments; a placeholder waiting to sync has no names yet. */
function usesText(e: TimelineEvent): string | null {
  const uses = (e.data as D).uses;
  if (!Array.isArray(uses)) return null;
  const named = (uses as TimelineUse[]).filter((u) => typeof u?.product_name === "string");
  return named.length ? strings.gear.used.usedLine(named) : null;
}

const TWO_LINES: CSSProperties = {
  display: "-webkit-box",
  WebkitBoxOrient: "vertical",
  WebkitLineClamp: 2,
  overflow: "hidden",
};

/**
 * Events as tappable rows: icon, words, when; harvests that set a record carry a badge. `canOpen` limits which open.
 * `plant`: a plant's history, where care logged on its system or vessel costs "its share".
 */
export function TimelineList({
  events,
  onOpen,
  canOpen = () => true,
  plant = false,
  clamp = false,
}: {
  events: TimelineEvent[];
  onOpen?: (e: TimelineEvent) => void;
  canOpen?: (e: TimelineEvent) => boolean;
  plant?: boolean;
  /** Cut each row's words off after two lines. */
  clamp?: boolean;
}) {
  const isToday = useIsToday();
  const currency = useShownCurrency();
  const now = new Date();
  return (
    <div className="timeline stagger">
      {events.map((e, i) => {
        const d = e.data as D;
        // In flight (pending:) or waiting in the offline queue (queued:): not openable yet.
        const queued = e.id.startsWith("queued:");
        const pending = queued || e.id.startsWith("pending:");
        const used = usesText(e);
        const via = d.via as { label?: unknown; reason?: unknown } | undefined;
        // What priced uses cost here; what a harvest was worth (in the "in" colour). Nothing for nulls.
        const cost = typeof d.cost_minor === "number" ? d.cost_minor : null;
        const value = e.kind === "harvest" && typeof d.value_minor === "number" ? d.value_minor : null;
        const share = plant && cost !== null && (d.scope_type === "system" || d.scope_type === "vessel");
        const usedLine = share ? [used, strings.costs.money.itsShareTag].filter(Boolean).join(" · ") : used;
        return (
          <button
            key={e.id}
            type="button"
            className="timeline-item"
            style={{ "--i": i } as CSSProperties}
            onClick={() => onOpen?.(e)}
            disabled={pending || !onOpen || !canOpen(e)}
          >
            <span className="timeline-icon">
              <Icon
                name={e.kind === "maintenance" ? (CARE_ICON[d.kind as CareKind] ?? ICONS.maintenance) : ICONS[e.kind]}
                size={17}
              />
            </span>
            <span className="timeline-text">
              <span style={clamp ? TWO_LINES : undefined}>{eventText(e)}</span>
              {e.kind === "graduated" && (
                <span className="timeline-uses">{strings.timeline.batchNotes(num(d.batch_notes) ?? 0)}</span>
              )}
              {usedLine && <span className="timeline-uses">{usedLine}</span>}
              {typeof via?.label === "string" && (
                <span className="timeline-via">{strings.activity.via(via.label)}</span>
              )}
              {d.record === true && (
                <Badge tone="ok">{isToday(e.time) ? strings.plant.newBadge : strings.history.record}</Badge>
              )}
              {typeof via?.reason === "string" && <span className="timeline-reason">{via.reason}</span>}
            </span>
            {e.kind === "photo" && typeof d.thumb_url === "string" && (
              <img className="timeline-thumb" src={d.thumb_url} alt="" loading="lazy" />
            )}
            {cost !== null && (
              <span className="timeline-money tabular" data-testid="timeline-money">
                {formatMoney(cost, currency)}
              </span>
            )}
            {value !== null && (
              <span className="timeline-money tabular money-in" data-testid="timeline-money">
                +{formatMoney(value, currency)}
              </span>
            )}
            <span className="timeline-when">
              {relTime(e.time, now)}
              {queued && <PendingMark />}
            </span>
            {e.kind === "graduated" && <Icon name="forward" size={16} className="kit-row-chevron" />}
          </button>
        );
      })}
    </div>
  );
}
