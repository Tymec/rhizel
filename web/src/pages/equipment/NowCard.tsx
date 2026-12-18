import type { EquipmentDetail } from "@rhizel/shared";
import { agoText } from "../../components/external/externalWords";
import { levelWord } from "../../components/gear/gearState";
import { Card, Row } from "../../components/kit";
import { scheduleHours } from "../../energy";
import { strings } from "../../strings";

const P = strings.gear.page;
const M = strings.gear.equipment.measured;

/** What it reaches now, from the page's own answer: "Whole room", or the areas and things by name. */
const reachLine = (e: EquipmentDetail) =>
  e.reaches.whole_room
    ? strings.gear.equipment.reachWords.wholeRoom
    : [...e.reaches.areas.map((a) => a.name), ...e.reaches.items.map((i) => i.name)].join(", ") ||
      strings.gear.equipment.reachWords.nothing;

/** What it is set to now, what it draws and (on the phone) what it reaches. */
export function NowCard({ e, withReach }: { e: EquipmentDetail; withReach: boolean }) {
  // A tool draws nothing and reaches nothing: its page leads with Upkeep.
  if (e.kind === "tool") return null;
  const measuredAt = e.measured_level !== null ? levelWord(e.measured_level, e.level_max) : null;
  return (
    <section className="stack-tight" aria-label={P.now}>
      <div className="section-h">
        <h2>{P.now}</h2>
      </div>
      <Card>
        {e.kind === "light" && e.level !== null && <Row title={P.level} side={levelWord(e.level, e.level_max)} />}
        {e.kind === "fan" && e.level !== null && <Row title={P.speed} side={levelWord(e.level, e.level_max)} />}
        {e.kind === "light" && e.on_at && e.off_at && (
          <Row title={P.schedule} side={P.scheduleLine(e.on_at, e.off_at, scheduleHours(e.on_at, e.off_at))} />
        )}
        {e.kind === "heater" && e.setpoint_c !== null && <Row title={P.setTo} side={`${e.setpoint_c} °C`} />}
        {e.used_watts !== null && (
          <Row
            title={P.uses}
            sub={e.measured_watts !== null ? M.line(e.measured_watts, measuredAt) : undefined}
            side={P.usesLine(e.used_watts)}
          />
        )}
        {e.plug && (
          <Row
            title={strings.external.plug.row}
            sub={strings.external.plug.sub(e.plug.time ? agoText(e.plug.time) : "", e.plug.device)}
            side={strings.external.plug.line(e.plug.watts, e.plug.on)}
            dim={e.plug.stale}
          />
        )}
        {e.status === "retired" && <Row title={strings.gear.equipment.stop} dim />}
        {withReach && <Row title={P.reaches} sub={reachLine(e)} />}
      </Card>
    </section>
  );
}
