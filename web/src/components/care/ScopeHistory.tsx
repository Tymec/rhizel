import { relTime, type TimelineEvent } from "@rhizel/shared";
import { useState } from "react";
import { useScopeTimeline } from "../../api/careQueries";
import { strings } from "../../strings";
import { UsageSheet, usageOf } from "../gear/UsageSheet";
import { Card } from "../kit";
import { TimelineList } from "../Timeline";

type ScopeRef = { type: "system" | "vessel"; id: string; name: string };

/** A system's or vessel's history: the last 5, then all (UI design §6.5). */
export function ScopeHistory({ scope }: { scope: ScopeRef }) {
  const timeline = useScopeTimeline(scope);
  const [all, setAll] = useState(false);
  const [usage, setUsage] = useState<TimelineEvent | null>(null);
  const events = (timeline.data ?? []).filter((e) => e.kind !== "photo");
  if (!timeline.data || events.length === 0) return null;
  return (
    <section className="stack-tight" aria-label={strings.plant.history}>
      <div className="section-h">
        <h2>{strings.plant.history}</h2>
        {events.length > 5 && (
          <button type="button" className="link-button" onClick={() => setAll(!all)}>
            {all ? strings.scopeHistory.showLess : strings.scopeHistory.showAll(events.length)}
          </button>
        )}
      </div>
      <Card pad>
        <TimelineList
          events={all ? events : events.slice(0, 5)}
          onOpen={setUsage}
          canOpen={(e) => e.kind === "maintenance"}
        />
      </Card>
      {usage && (
        <UsageSheet
          {...usageOf(usage, { type: scope.type, id: scope.id })}
          place={scope.name}
          when={relTime(usage.time)}
          onClose={() => setUsage(null)}
        />
      )}
    </section>
  );
}
