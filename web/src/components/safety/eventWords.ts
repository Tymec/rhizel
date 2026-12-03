import { entityWords } from "@rhizel/shared";
import { strings } from "../../strings";

const S = strings.safety;

/** A maintenance scope in words: one probe, or every T1 tray. */
export const scopeWords = (scope: string) => (scope === "all_t1" ? S.activity.allT1 : entityWords(scope));

/**
 * A safety event in words ("Maintenance ended (leak tray 1)"), for the Safety log and a node's Recent list.
 * Null for an event that isn't a safety one.
 */
export function safetyEventWords(e: {
  type: string;
  entity_id?: string | null;
  data: Record<string, unknown>;
}): string | null {
  const line = S.events[e.type];
  if (!line) return null;
  if (e.type === "maintenance_on" || e.type === "maintenance_off")
    return line(e.data.scope ? scopeWords(String(e.data.scope)) : S.eventTray);
  const entity = e.entity_id ?? (typeof e.data.entity_id === "string" ? e.data.entity_id : null);
  return line(entity ? entityWords(entity) : e.type === "fault" ? S.eventNode : S.eventProbe);
}
