import type { AffectsEntry, LightDisplay, LightView, ServeTarget } from "@rhizel/shared";
import { useState } from "react";
import { useSettings } from "../../api/careQueries";
import { useLight } from "../../api/envQueries";
import { useAffects } from "../../api/gearQueries";
import { deviceSource, lightLine, luxText, readingAgo } from "../../lightLine";
import { strings } from "../../strings";
import { TrayHeatAction } from "../heat/TrayHeatAction";
import { Icon } from "../icons";
import { Card, Row } from "../kit";
import { useLogLight } from "../light/useLogLight";
import { loadErrorText } from "../SaveForm";
import { EquipmentSheet } from "./EquipmentSheet";
import { AFFECTS_ID } from "./GearRow";

const S = strings.gear.affects;
const E = strings.gear.equipment;

/** "Light · 45 W · Grow shelf": what it is, its power, and why it reaches this (the whole room, or the thing's name). */
const lineOf = (a: AffectsEntry) =>
  [
    strings.gear.kinds[a.equipment.kind],
    a.equipment.watts ? E.watts(a.equipment.watts) : null,
    a.via === "room" ? S.wholeRoom : a.via_name,
  ]
    .filter(Boolean)
    .join(" · ");

/**
 * What affects a plant, system or vessel: the devices that reach it now and why (its area, the thing itself, the
 * whole room). A light a plant or tray sits beside gets a Beside badge. Hidden when nothing reaches it, unless the
 * grower can add equipment from here.
 */
export function AffectsCard({
  type,
  id,
  locationId,
  roomName,
  canAdd,
  name,
}: {
  type: ServeTarget;
  id: string;
  locationId?: string;
  roomName?: string;
  canAdd: boolean;
  /** The thing's own name, for its light readings. */
  name?: string;
}) {
  const list = useAffects(type, id);
  const settings = useSettings();
  const light = useLight({ type, id });
  const readings = useLogLight();
  const lux = light.data && "lux" in light.data ? light.data.lux : null;
  const plantLight = light.data && "light" in light.data ? light.data.light : null;
  // Adding opens the sheet; a row opens the equipment's own page.
  const [sheetOpen, setSheetOpen] = useState(false);
  // The same section while it loads, so a tap on the gear icons already has somewhere to go.
  if (list.isPending)
    return (
      <section id={AFFECTS_ID} tabIndex={-1} className="stack-tight affects" aria-label={S.title}>
        <span className="skel skel-gear" aria-hidden="true" />
      </section>
    );
  if (!list.data && !list.isError) return null;
  if (list.data?.length === 0 && !canAdd && !lux && !plantLight) return null;
  const entries = list.data ?? [];
  return (
    <section id={AFFECTS_ID} tabIndex={-1} className="stack-tight affects" aria-label={S.title}>
      <div className="section-h">
        <h2>{S.title}</h2>
        <span className="section-h-links">
          {type === "vessel" && canAdd && <TrayHeatAction vessel={{ id, name: name ?? "" }} />}
          {canAdd && locationId && (
            <button type="button" className="link-button settings-add" onClick={() => setSheetOpen(true)}>
              <Icon name="plus" size={16} />
              {E.add}
            </button>
          )}
        </span>
      </div>
      <Card>
        {list.isError && (
          <p className="form-error gear-pad" role="alert">
            {loadErrorText(list.error)}
          </p>
        )}
        {list.data?.length === 0 && !lux && !plantLight && <p className="muted small gear-pad">{S.none}</p>}
        {entries.map((a) => (
          <Row
            key={`${a.equipment.id}:${a.via}:${a.via_name}`}
            title={
              <>
                {a.equipment.name}
                {a.position === "beside" && <span className="badge badge-plain affects-badge">{S.beside}</span>}
              </>
            }
            sub={lineOf(a)}
            to={`/equipment/${a.equipment.id}`}
            chevron
          />
        ))}
        {plantLight && (
          <Row
            title={strings.light.title}
            sub={<LightText light={plantLight} display={settings.data?.light_display ?? "lux"} />}
            onClick={() =>
              readings.list({
                thing: { type: plantLight.from.type, id: plantLight.from.id, name: plantLight.from.name },
                logThing: { type, id, name: name ?? plantLight.from.name },
              })
            }
            chevron
          />
        )}
        {lux && (
          <Row
            title={strings.light.title}
            sub={
              <span className="light-muted">
                {[luxText(lux.value), deviceSource(lux), readingAgo(lux.time)].filter(Boolean).join(" · ")}
              </span>
            }
            onClick={() => readings.list({ thing: { type, id, name: name ?? strings.light.title } })}
            chevron
          />
        )}
      </Card>
      {plantLight && !plantLight.stale && (plantLight.range || plantLight.dli_range) && (
        <p className="muted small">{rangeLine(plantLight)}</p>
      )}
      {readings.sheet}
      {locationId && (
        <EquipmentSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          locationId={locationId}
          roomName={roomName}
          preServe={canAdd ? { type, id } : undefined}
        />
      )}
    </section>
  );
}

/** The light line: lux, DLI or both against the plant's range, coloured by how it sits. */
function LightText({ light, display }: { light: LightView; display: LightDisplay }) {
  const line = lightLine(light, display);
  return <span className={`light-${line.tone}`}>{line.text}</span>;
}

/** "Range for this stage: 10k–30k lx, 12–30 mol/day." */
function rangeLine(l: LightView): string {
  const [a, b] = l.range ?? [0, 0];
  const lux = l.range ? strings.light.luxRange(luxText(a).replace(" lx", ""), luxText(b)) : null;
  const dli = l.dli_range ? strings.light.dliRange(l.dli_range[0], l.dli_range[1]) : null;
  return strings.light.rangeLine(lux, dli);
}
