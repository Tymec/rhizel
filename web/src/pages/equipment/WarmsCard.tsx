import type { EquipmentDetail, HeaterWarms, HeatPlace } from "@rhizel/shared";
import { useState } from "react";
import { useWarms } from "../../api/heatQueries";
import { shortDay } from "../../components/care/careWords";
import { MoveHeatSheet } from "../../components/heat/MoveHeatSheet";
import { Card, Row } from "../../components/kit";
import { loadErrorText } from "../../components/SaveForm";
import { strings } from "../../strings";

const S = strings.heat.warms;

const href = (p: HeatPlace) =>
  `/${p.type === "plant" ? "plants" : p.type === "system" ? "systems" : "vessels"}/${p.id}`;

/** What a movable heater warms now, since when, with Move (stands where Reaches does for other equipment). */
export function WarmsCard({ e, roomName }: { e: EquipmentDetail; roomName?: string }) {
  const warms = useWarms(e.id);
  const [open, setOpen] = useState(false);
  const data: HeaterWarms | undefined = warms.data;
  return (
    <section className="stack-tight" aria-label={S.title}>
      <div className="section-h">
        <h2>{S.title}</h2>
        {data && (
          <button
            type="button"
            className="link-button settings-add"
            aria-label={S.moveLabel(e.name)}
            onClick={() => {
              // What it warms can have been changed on another device since this page loaded.
              void warms.refetch();
              setOpen(true);
            }}
          >
            {S.move}
          </button>
        )}
      </div>
      {warms.isPending ? (
        <span className="skel skel-gear" aria-hidden="true" />
      ) : (
        <Card>
          {warms.isError && !data && (
            <p className="form-error gear-pad" role="alert">
              {loadErrorText(warms.error)}
            </p>
          )}
          {data?.places.length === 0 && <p className="muted small gear-pad">{S.none}</p>}
          {data?.places.map((p) => (
            <Row
              key={`${p.type}:${p.id}`}
              to={href(p)}
              title={p.name}
              sub={S.row(p.batches, p.since ? shortDay(p.since) : null) || undefined}
              chevron
            />
          ))}
        </Card>
      )}
      {open && data && (
        <MoveHeatSheet warms={data} locationId={e.location_id} roomName={roomName} onClose={() => setOpen(false)} />
      )}
    </section>
  );
}
