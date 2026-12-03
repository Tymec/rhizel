import { harvestWeeks, lastWeeks } from "@rhizel/shared";
import { type ReactNode, useId } from "react";
import type { useHarvests } from "../../api/plantQueries";
import { useIsToday } from "../../components/care/careWords";
import { HarvestValues } from "../../components/costs/HarvestValues";
import { Badge, Card } from "../../components/kit";
import { strings } from "../../strings";

export type HarvestData = NonNullable<ReturnType<typeof useHarvests>["data"]>;

/** Weeks with a harvest before "per week" and "best week" mean anything (one harvest reads 85/85/85). */
const WEEKLY_FROM = 3;

/** Totals shown on the harvest card and, on wide screens, as the hero's stat tiles. */
function harvestNumbers(data: HarvestData, endedAt: string | null) {
  const s = data.stats;
  const first = data.harvests.reduce<string | null>((a, h) => (a === null || h.time < a ? h.time : a), null);
  const weeks = harvestWeeks(first, endedAt ?? new Date().toISOString());
  const weekly = s.per_week.length >= WEEKLY_FROM;
  return {
    total: s.total_weight_g,
    perWeek: weekly ? s.total_weight_g / weeks : null,
    best: weekly ? Math.max(0, ...s.per_week.map((w) => w.weight_g)) : null,
    biggest: s.biggest_fruit_g,
  };
}

const g = (v: number) => `${Math.round(v)} g`;

export function HeroStats({ data, endedAt }: { data: HarvestData; endedAt: string | null }) {
  const n = harvestNumbers(data, endedAt);
  const tiles: [number | null, string][] = [
    [n.total, strings.plant.harvested],
    [n.perWeek, strings.plant.perWeekCap],
    [n.best, strings.plant.bestWeekCap],
    [n.biggest, strings.plant.biggestCap],
  ];
  return (
    <div className="stat-tiles">
      {tiles
        .filter(([v]) => v !== null)
        .map(([v, label]) => (
          <div key={label} className="stat-tile">
            <b className="tabular">{g(v!)}</b>
            <span>{label}</span>
          </div>
        ))}
    </div>
  );
}

/** Grams per week for the last 8 weeks, empty weeks included (UI design §11.1). */
function HarvestBars({ data, endedAt }: { data: HarvestData; endedAt: string | null }) {
  const weeks = lastWeeks(data.stats.per_week, endedAt ? new Date(endedAt) : new Date(), 8);
  const max = Math.max(...weeks.map((w) => w.weight_g));
  return (
    <div className="bars">
      <div className="bars-plot" role="img" aria-label={strings.plant.barsAria(Math.round(max))}>
        {weeks.map((w) => (
          <div key={w.week} className="bars-col">
            <span className="bars-g tabular">{w.weight_g ? Math.round(w.weight_g) : ""}</span>
            <span
              className={w.weight_g === max && max > 0 ? "bars-bar bars-best" : "bars-bar"}
              style={{ height: max ? Math.max(3, (w.weight_g / max) * 110) : 3 }}
            />
          </div>
        ))}
      </div>
      <div className="bars-labels" aria-hidden="true">
        {weeks.map((w) => (
          <span key={w.week}>{w.label}</span>
        ))}
      </div>
    </div>
  );
}

export function HarvestCard({
  data,
  endedAt,
  plantId,
  species,
  compact = false,
  values = true,
}: {
  data: HarvestData;
  endedAt: string | null;
  plantId: string;
  species: { id: string; common: string };
  compact?: boolean;
  /** The valued harvests' rows; the wide page leaves them to the money panel's Harvests line. */
  values?: boolean;
}) {
  const id = useId();
  const isToday = useIsToday();
  const s = data.stats;
  const n = harvestNumbers(data, endedAt);
  const newRecord = data.harvests.some((h) => h.record && isToday(h.time));
  return (
    <section className="stack-tight" aria-labelledby={id}>
      <div className="section-h">
        <h2 id={id}>{strings.plant.harvests}</h2>
        {compact && <span className="muted small">{strings.plant.lastWeeks}</span>}
      </div>
      {compact ? (
        <div className="kit-card card-section stack-tight">
          <HarvestBars data={data} endedAt={endedAt} />
          {s.biggest_fruit_g !== null && (
            <div className="stat-row">
              <Stat
                value={g(s.biggest_fruit_g)}
                label={strings.plant.biggest}
                extra={newRecord ? <Badge tone="ok">{strings.plant.newBadge}</Badge> : null}
              />
              <Stat value={g(s.smallest_fruit_g ?? 0)} label={strings.plant.smallest} />
              <Stat
                value={g(s.average_fruit_g ?? 0)}
                label={strings.plant.averageOf(data.harvests.reduce((a, h) => a + (h.fruits_g?.length ?? 0), 0))}
              />
            </div>
          )}
          {values && <HarvestValues plantId={plantId} species={species} />}
        </div>
      ) : (
        // Phone: the chart sits in the card with its numbers, as on wide screens (never bare on the page).
        <Card className="harvest-card">
          <HarvestBars data={data} endedAt={endedAt} />
          <div className="harvest-stats">
            <div className="stat-row">
              <Stat value={g(n.total)} label={strings.plant.total} />
              {n.perWeek !== null && <Stat value={g(n.perWeek)} label={strings.plant.perWeek} />}
              {n.best !== null && <Stat value={g(n.best)} label={strings.plant.bestWeek} />}
            </div>
            {s.biggest_fruit_g !== null && (
              <div className="stat-row records">
                <Stat
                  value={g(s.biggest_fruit_g)}
                  label={strings.plant.biggest}
                  extra={newRecord ? <Badge tone="ok">{strings.plant.newBadge}</Badge> : null}
                />
                <Stat value={g(s.smallest_fruit_g ?? 0)} label={strings.plant.smallest} />
                <Stat
                  value={g(s.average_fruit_g ?? 0)}
                  label={strings.plant.averageOf(data.harvests.reduce((a, h) => a + (h.fruits_g?.length ?? 0), 0))}
                />
              </div>
            )}
            {values && <HarvestValues plantId={plantId} species={species} />}
          </div>
        </Card>
      )}
    </section>
  );
}

function Stat({ value, label, extra }: { value: string; label: string; extra?: ReactNode }) {
  return (
    <div className="stat">
      <b className="tabular">{value}</b>
      <span>
        {label} {extra}
      </span>
    </div>
  );
}
