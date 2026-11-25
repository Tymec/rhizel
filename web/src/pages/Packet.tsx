import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useDeletePacket, usePacket, useRestorePacket, useUseUpPacket } from "../api/packetQueries";
import { useSpeciesList, useVessels } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { BatchForm } from "../components/BatchParts";
import { useToday } from "../components/care/careWords";
import { describeDay } from "../components/DateField";
import { Card, GroupHeader, PageTitle, Row, TopBar } from "../components/kit";
import { HintBadge, PacketForm, packetCountText, packetName } from "../components/PacketParts";
import { PhotoInput } from "../components/PhotoInput";
import { errorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { useOnline } from "../offline/online";
import { strings } from "../strings";
import { monthYear } from "../strings/packets";

const S = strings.packets;

/** One seed packet: what's left, how well it came up, the batches sown from it (design: seed stash). */
export function Packet() {
  const { id = "" } = useParams();
  const packet = usePacket(id);
  const species = useSpeciesList();
  const vessels = useVessels({ include_archived: "true" });
  const useUp = useSingleFlight(useUseUpPacket(id));
  const restore = useSingleFlight(useRestorePacket(id));
  const online = useOnline();
  const today = useToday();
  const [sheet, setSheet] = useState<"edit" | "photo" | "sow" | null>(null);
  if (!packet.data)
    return packet.error ? <p className="page muted">{errorText(packet.error)}</p> : <Skeleton kind="page" />;
  const p = packet.data;
  const sp = species.data?.find((s) => s.id === p.species_id);
  const common = (sid: string) => species.data?.find((s) => s.id === sid)?.names.common ?? sid;
  const name = packetName(p, common);
  const vesselName = (vid: string) => vessels.data?.find((v) => v.id === vid)?.name ?? "";
  const age = [S.ageLine(p), p.hint === "old" ? S.oldLine : p.keeps_until ? S.keeps(p.keeps_until) : null].filter(
    Boolean,
  );
  const error = useUp.error ?? restore.error;

  return (
    <section className="page stack">
      <TopBar backTo="/propagation?tab=seeds" backLabel={strings.pages.propagation} title={name} />
      <PageTitle title={name} aside={[sp?.names.common, sp?.names.latin].filter(Boolean).join(" · ")} />
      {p.photo_thumb && <img className="packet-photo" src={p.photo_thumb} alt={name} />}
      <div className="packet-stats">
        <div className="card packet-stat">
          <b>{packetCountText(p)}</b>
          <span className="muted small">{S.usedIn(p.used, p.batches)}</span>
        </div>
        {p.germination_rate !== null && (
          <div className="card packet-stat">
            <b>{strings.propagation.percent(p.germination_rate)}</b>
            <span className="muted small">{S.cameUp(p.batches)}</span>
          </div>
        )}
      </div>
      {age.length > 0 && (
        <p className="muted packet-age">
          {age.join(" · ")} <HintBadge hint={p.hint === "sow_soon" ? p.hint : null} />
        </p>
      )}
      {!p.used_up && (
        <button type="button" className="button-main" onClick={() => setSheet("sow")}>
          {S.sow}
        </button>
      )}
      {p.batch_list.length > 0 && (
        <section aria-label={S.sownFrom}>
          <GroupHeader title={S.sownFrom} count={p.batch_list.length} />
          <Card>
            {p.batch_list.map((b) => {
              const sprouted = Math.max(0, ...b.counts.map((c) => c.sprouted));
              const later = b.packet_taken === 0 && p.count_kind === "exact";
              return (
                <Row
                  key={b.id}
                  to={`/batches/${b.id}`}
                  title={vesselName(b.vessel_id) || name}
                  sub={[
                    `${S.sownOn(describeDay(b.sown_at, today).main)} · ${b.counts.length ? S.cameUpOf(sprouted, b.sown_count) : S.sownCount(b.sown_count)}`,
                    later ? S.linkedLater : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                />
              );
            })}
          </Card>
        </section>
      )}
      <div>
        <GroupHeader title={S.details} />
        <Card>
          <dl className="packet-details">
            <dt>{S.fields.source}</dt>
            <dd>{p.source ?? "—"}</dd>
            <dt>{S.fields.packed}</dt>
            <dd>{p.packed_on ? monthYear(p.packed_on) : "—"}</dd>
            <dt>{S.fields.bought}</dt>
            <dd>{p.bought_on ? monthYear(p.bought_on) : "—"}</dd>
            <dt>{S.seedLife}</dt>
            <dd>{sp?.seed_life_years ? S.years(sp.seed_life_years) : "—"}</dd>
            {p.notes && (
              <>
                <dt>{S.fields.notes}</dt>
                <dd>{p.notes}</dd>
              </>
            )}
          </dl>
        </Card>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {errorText(error)}
        </p>
      )}
      <div className="header-actions">
        <button type="button" className="button-soft" onClick={() => setSheet("edit")}>
          {S.edit}
        </button>
        <button type="button" className="button-soft" onClick={() => setSheet("photo")}>
          {S.addPhoto}
        </button>
        {p.used_up_at ? (
          <button
            type="button"
            className="button-soft"
            disabled={!online || restore.isPending}
            onClick={() => restore.mutate(undefined)}
          >
            {S.restore}
          </button>
        ) : (
          !p.used_up && (
            <button
              type="button"
              className="button-soft"
              disabled={!online || useUp.isPending}
              onClick={() => useUp.mutate(undefined)}
            >
              {S.useUp}
            </button>
          )
        )}
      </div>
      {p.batches === 0 && <DeletePacket id={p.id} name={name} />}
      <Sheet open={sheet === "edit"} title={S.editTitle} sub={name} onClose={() => setSheet(null)}>
        {sheet === "edit" && <PacketForm packet={p} onDone={() => setSheet(null)} />}
      </Sheet>
      <Sheet open={sheet === "sow"} title={strings.propagation.newBatch} sub={name} onClose={() => setSheet(null)}>
        {sheet === "sow" && (
          <BatchForm
            vessels={(vessels.data ?? []).filter((v) => v.status === "active")}
            packetId={p.id}
            onDone={() => setSheet(null)}
          />
        )}
      </Sheet>
      <Sheet open={sheet === "photo"} title={strings.photo.title} sub={name} onClose={() => setSheet(null)}>
        <PhotoInput ownerType="packet" ownerId={p.id} onDone={() => setSheet(null)} />
      </Sheet>
    </section>
  );
}

function DeletePacket({ id, name }: { id: string; name: string }) {
  const del = useSingleFlight(useDeletePacket(id));
  const navigate = useNavigate();
  const online = useOnline();
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button type="button" className="button-danger" onClick={() => setAsking(true)}>
        {S.delete}
      </button>
    );
  return (
    <div className="card stack-tight">
      <p>{S.deleteAsk(name)}</p>
      {del.error && (
        <p className="form-error" role="alert">
          {errorText(del.error)}
        </p>
      )}
      <button
        type="button"
        className="button-danger"
        disabled={!online || del.isPending}
        onClick={() =>
          del.mutate(undefined, { onSuccess: () => navigate("/propagation?tab=seeds", { replace: true }) })
        }
      >
        {S.deleteConfirm}
      </button>
      <button type="button" className="button-soft" onClick={() => setAsking(false)}>
        {strings.actions.cancel}
      </button>
    </div>
  );
}
