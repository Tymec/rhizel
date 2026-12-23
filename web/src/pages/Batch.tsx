import { relTime } from "@rhizel/shared";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { useBatchHeat } from "../api/heatQueries";
import { useBatch, useBatchPhotos, useLogCount, useSetBatchStatus, useVessel } from "../api/propagationQueries";
import { useSpeciesIcons, useSpeciesList } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { ThingCameras } from "../components/cameras/ThingCameras";
import { GearRow, shownGear } from "../components/gear/GearRow";
import { BatchHeatCard } from "../components/heat/BatchHeatCard";
import { HeatCompareCard, hasHeatComparison } from "../components/heat/HeatCompareCard";
import { Card, Row, TopBar } from "../components/kit";
import { PlantIcon } from "../components/PlantIcon";
import { PhotoStrip } from "../components/photos/PhotoStrip";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { Stepper } from "../components/Stepper";
import { useToast } from "../components/Toast";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { BatchEditForm } from "./BatchEdit";
import { BatchNotes } from "./BatchNotes";
import { GraduateSheet } from "./Graduate";

export function Batch() {
  const { id = "" } = useParams();
  const batch = useBatch(id);
  const vessel = useVessel(batch.data?.vessel_id ?? "");
  const photos = useBatchPhotos(id);
  const species = useSpeciesList();
  const iconOf = useSpeciesIcons();
  const heat = useBatchHeat(id);
  const status = useSingleFlight(useSetBatchStatus(id));
  const toast = useToast();
  const wide = useWide();
  const [sheet, setSheet] = useState<"count" | "graduate" | "edit" | null>(null);
  if (!batch.data)
    return batch.error ? <p className="page muted">{loadErrorText(batch.error)}</p> : <Skeleton kind="page" />;
  const b = batch.data;
  const common = species.data?.find((s) => s.id === b.species_id)?.names.common ?? b.species_id;
  const heading = b.cultivar || common;
  const subline = [b.cultivar ? common : null, relTime(`${b.sown_at}T12:00:00`)].filter(Boolean).join(" · ");
  const last = b.counts.at(-1);
  const pct = b.germination_rate !== null ? strings.propagation.percent(b.germination_rate) : "—";

  const counts = b.counts.length > 0 && (
    <div className="stack-tight">
      <div className="section-h">
        <h2>{strings.batch.counts}</h2>
        {wide && b.days_to_first_sprout !== null && (
          <span className="muted small">{strings.batch.firstSprout(b.days_to_first_sprout)}</span>
        )}
      </div>
      <Card>
        {[...b.counts].reverse().map((c) => (
          <Row key={c.time} title={strings.batch.countRow(c.sprouted, c.alive)} side={relTime(c.time)} />
        ))}
      </Card>
    </div>
  );
  const own = heat.data?.heat;
  const comparable = heat.data !== undefined && hasHeatComparison(heat.data.compare);
  // Never on heat, no heater near it and no heated batch of its kind: a grower without a mat needn't read about it.
  const showHeat =
    own !== undefined &&
    (own.class === "not_known" || comparable || own.whole_room.length > 0 || own.spans.some((s) => s.name !== null));
  const heatCard = own
    ? showHeat && <BatchHeatCard heat={own} daysToSprout={b.days_to_first_sprout} />
    : heat.error && (
        <p className="form-error" role="alert">
          {loadErrorText(heat.error)}
        </p>
      );
  // A batch from before heat was recorded has nothing of its own to set against the others.
  const compareCard = heat.data && comparable && own?.class !== "not_known" && (
    <HeatCompareCard compare={heat.data.compare} kind={common} link={wide} />
  );

  const notes = <BatchNotes batchId={b.id} sub={strings.batch.noteSub(heading, relTime(`${b.sown_at}T12:00:00`))} />;

  return (
    <section className="page page-narrow stack">
      <TopBar
        backTo={`/vessels/${b.vessel_id}`}
        backLabel={vessel.data?.name ?? strings.propagation.vessel}
        title={heading}
      />
      <header className="page-head">
        <div className="page-head-main hero">
          <PlantIcon icon={iconOf(b.species_id)} size={72} label={common} />
          <div className="hero-main">
            <h1 className="hero-title">{heading}</h1>
            <div className="muted">{subline}</div>
            {shownGear(b, "page").length > 0 && (
              <div className="page-head-badges">
                <GearRow thing={b} scope="page" />
              </div>
            )}
            {b.packet ? (
              <Link to={`/packets/${b.packet.id}`} className="small batch-packet-link">
                {`${strings.batch.fromPacketShort}: ${b.packet.name} ›`}
              </Link>
            ) : (
              b.seed_source && <div className="muted small">{b.seed_source}</div>
            )}
          </div>
        </div>
        {wide && b.status === "active" && (
          <div className="page-head-actions">
            {b.remaining > 0 && (
              <button type="button" className="button-outline" onClick={() => setSheet("graduate")}>
                {strings.batch.graduate}
              </button>
            )}
            <button type="button" className="button-primary" onClick={() => setSheet("count")}>
              {strings.batch.logCount}
            </button>
          </div>
        )}
      </header>
      <div className="number-tiles">
        <div>
          <b className="tabular">{b.sown_count}</b>
          <span>{strings.batch.sown}</span>
        </div>
        <div>
          <b className="tabular">{last?.sprouted ?? 0}</b>
          <span>{strings.batch.sproutedPct(pct)}</span>
        </div>
        <div>
          <b className="tabular">{b.remaining}</b>
          <span>{strings.batch.left}</span>
        </div>
      </div>
      {!wide && b.status === "active" && (
        <div className="header-actions">
          <button type="button" className="button-main" onClick={() => setSheet("count")}>
            {strings.batch.logCount}
          </button>
          {b.remaining > 0 && (
            <button type="button" className="button-soft" onClick={() => setSheet("graduate")}>
              {strings.batch.graduate}
            </button>
          )}
        </div>
      )}
      {!wide && b.days_to_first_sprout !== null && (
        <p className="muted small">{strings.batch.firstSprout(b.days_to_first_sprout)}</p>
      )}
      {wide && (counts || heatCard || compareCard) ? (
        <div className="equipment-cols">
          <div className="stack">
            {counts}
            {heatCard}
          </div>
          <div className="stack">
            {compareCard}
            {notes}
          </div>
        </div>
      ) : (
        <>
          {counts}
          {heatCard}
          {compareCard}
          {notes}
        </>
      )}
      <ThingCameras type="batch" id={b.id} />
      <PhotoStrip
        photos={photos.data}
        error={photos.error}
        ownerName={heading}
        gallery={`batch=${b.id}`}
        add={{ ownerType: "batch", ownerId: b.id }}
      />
      {wide ? (
        <div className="batch-foot-actions">
          <button type="button" className="button-outline" onClick={() => setSheet("edit")}>
            {strings.batch.edit}
          </button>
          <button
            type="button"
            className="link-button"
            disabled={status.isPending}
            onClick={() =>
              status.mutate(b.status === "active" ? "done" : "active", {
                onSuccess: () => toast.show(b.status === "active" ? strings.batch.done : strings.batch.reopen),
              })
            }
          >
            {b.status === "active" ? strings.batch.markDone : strings.batch.reopen}
          </button>
        </div>
      ) : (
        <>
          <button type="button" className="button-soft" onClick={() => setSheet("edit")}>
            {strings.batch.edit}
          </button>
          <button
            type="button"
            className="link-button"
            disabled={status.isPending}
            onClick={() =>
              status.mutate(b.status === "active" ? "done" : "active", {
                onSuccess: () => toast.show(b.status === "active" ? strings.batch.done : strings.batch.reopen),
              })
            }
          >
            {b.status === "active" ? strings.batch.markDone : strings.batch.reopen}
          </button>
        </>
      )}

      <GraduateSheet open={sheet === "graduate"} batch={b} common={common} onClose={() => setSheet(null)} />
      {sheet === "edit" && (
        <BatchEditForm
          b={b}
          onDone={() => setSheet(null)}
          renderLayout={(body, footer) => (
            <Sheet open title={strings.batch.editTitle} sub={common} onClose={() => setSheet(null)} footer={footer}>
              {body}
            </Sheet>
          )}
        />
      )}
      {sheet === "count" && (
        <CountSheet id={b.id} sub={common} sown={b.sown_count} last={last} onClose={() => setSheet(null)} />
      )}
    </section>
  );
}

function CountSheet({
  id,
  sub,
  sown,
  last,
  onClose,
}: {
  id: string;
  sub: string;
  sown: number;
  last?: { sprouted: number; alive: number };
  onClose: () => void;
}) {
  const log = useSingleFlight(useLogCount(id));
  const toast = useToast();
  const [sprouted, setSprouted] = useState(last?.sprouted ?? 0);
  const [alive, setAlive] = useState(last?.alive ?? 0);
  const footer = (
    <button
      type="button"
      className="button-main"
      disabled={log.isPending}
      onClick={() =>
        log.mutate(
          { sprouted, alive },
          {
            onSuccess: () => {
              onClose();
              toast.show(strings.batch.saveCount);
            },
          },
        )
      }
    >
      {strings.batch.saveCount}
    </button>
  );
  return (
    <Sheet open title={strings.batch.logCountTitle} sub={sub} onClose={onClose} footer={footer}>
      <div className="stepper-grid">
        <Stepper
          id="sprouted"
          label={strings.batch.sprouted}
          value={sprouted}
          onChange={(v) => {
            setSprouted(v);
            setAlive(Math.min(alive, v));
          }}
          step={1}
          min={0}
          max={sown}
        />
        <Stepper
          id="alive"
          label={strings.batch.alive}
          value={alive}
          onChange={setAlive}
          step={1}
          min={0}
          max={sprouted}
        />
      </div>
      {log.error && (
        <p className="form-error" role="alert">
          {errorText(log.error)}
        </p>
      )}
    </Sheet>
  );
}
