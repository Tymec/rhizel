import type { EquipmentDetail } from "@rhizel/shared";
import { agoText } from "../../components/external/externalWords";
import { useDeviceReadings } from "../../components/external/useDeviceReadings";
import { Card, Row } from "../../components/kit";
import type { LightThing } from "../../components/light/LogLightSheet";
import { useLogLight } from "../../components/light/useLogLight";
import { luxText, readingAgo } from "../../lightLine";
import { strings } from "../../strings";

const P = strings.gear.page;
const T = strings.light;

/** The things a lamp reaches, as places a lux reading can be about (areas first). */
export function reachedThings(e: EquipmentDetail): LightThing[] {
  return [
    ...e.reaches.areas.map((a): LightThing => ({ type: "area", id: a.id, name: a.name })),
    ...e.reaches.items.map((i): LightThing => ({ type: i.type, id: i.id, name: i.name })),
  ];
}

/**
 * A heater's probe readings (with Log, even when empty), or the newest lux at each thing a light reaches. Hidden for
 * a light with nothing read yet and for every other kind.
 */
export function ReadingsCard({ e }: { e: EquipmentDetail }) {
  const { log, list, sheet } = useLogLight();
  const heater = e.kind === "heater";
  const placed = useDeviceReadings("equipment", e.id);
  const probe = placed.find((p) => p.reading.metric === "probe_c");
  if (e.kind !== "light" && !heater) return null;
  if (!heater && e.readings.length === 0) return null;
  const places = reachedThings(e);
  const self: LightThing = { type: "equipment", id: e.id, name: e.name };
  const placeOf = (type: string, id: string): LightThing =>
    places.find((p) => p.type === type && p.id === id) ?? { type: type as LightThing["type"], id, name: T.thisPlace };
  const logIt = () => (heater ? log({ thing: self, metric: "probe_c" }) : log({ thing: places[0]!, choices: places }));
  // A row opens that thing's last readings, where one can be deleted.
  const open = (r: EquipmentDetail["readings"][number]) =>
    heater ? list({ thing: self, metric: "probe_c" }) : list({ thing: placeOf(r.target_type, r.target_id) });
  return (
    <section className="stack-tight" aria-label={P.readings}>
      <div className="section-h">
        <h2>{P.readings}</h2>
        {(heater || places.length > 0) && (
          <button type="button" className="link-button" onClick={logIt}>
            {heater ? P.logProbe : T.log}
          </button>
        )}
      </div>
      <Card>
        {heater && e.latest_probe?.source === "device" && probe && (
          <Row
            title={strings.external.plug.probeFrom(probe.device.name)}
            sub={probe.reading.last_at ? agoText(probe.reading.last_at) : undefined}
            side={`${e.latest_probe.value} °C`}
            dim={e.latest_probe.stale}
          />
        )}
        {e.readings.length === 0 && !(heater && e.latest_probe?.source === "device") && (
          <p className="muted gear-pad">{P.noProbe}</p>
        )}
        {e.readings.map((r) => (
          <Row
            key={r.id}
            title={heater ? readingAgo(r.time) : placeOf(r.target_type, r.target_id).name}
            sub={heater ? r.note : readingAgo(r.time)}
            side={heater ? `${r.value} °C` : luxText(r.value)}
            onClick={() => open(r)}
            chevron
          />
        ))}
      </Card>
      {sheet}
    </section>
  );
}
