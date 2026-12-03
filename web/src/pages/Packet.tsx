import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useDeletePacket, usePacket, useRestorePacket, useUseUpPacket } from "../api/packetQueries";
import { useSpeciesIcons, useSpeciesList, useVessels } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { BatchSheet } from "../components/BatchParts";
import { useToday } from "../components/care/careWords";
import { describeDay } from "../components/DateField";
import { Badge, Card, GroupHeader, Row, TopBar } from "../components/kit";
import { HintBadge, PacketSheet, packetCountText, packetName } from "../components/PacketParts";
import { PhotoSheet } from "../components/PhotoInput";
import { PlantIcon } from "../components/PlantIcon";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { useOnline } from "../offline/online";
import { strings } from "../strings";
import { monthYear } from "../strings/packets";
import { useWide } from "../useWide";

const S = strings.packets;

/** One seed packet: what's left, how well it came up, the batches sown from it (design: seed stash + §12). */
export function Packet() {
  const { id = "" } = useParams();
  const packet = usePacket(id);
  const species = useSpeciesList();
  const iconOf = useSpeciesIcons();
  const vessels = useVessels({ include_archived: "true" });
  const useUp = useSingleFlight(useUseUpPacket(id));
  const restore = useSingleFlight(useRestorePacket(id));
  const online = useOnline();
  const today = useToday();
  const wide = useWide();
  const [sheet, setSheet] = useState<"edit" | "photo" | "sow" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  if (!packet.data)
    return packet.error ? <p className="page muted">{loadErrorText(packet.error)}</p> : <Skeleton kind="page" />;
  const p = packet.data;
  const sp = species.data?.find((s) => s.id === p.species_id);
  const common = (sid: string) => species.data?.find((s) => s.id === sid)?.names.common ?? sid;
  const name = packetName(p, common);
  const vesselName = (vid: string) => vessels.data?.find((v) => v.id === vid)?.name ?? "";
  const speciesLine = [sp?.names.common, sp?.names.latin].filter(Boolean).join(" · ");
  const age = [S.ageLine(p), p.hint === "old" ? S.oldLine : p.keeps_until ? S.keeps(p.keeps_until) : null].filter(
    Boolean,
  );
  const error = useUp.error ?? restore.error;

  const toggleUseUp = p.used_up_at ? (
    <button
      type="button"
      className={wide ? "button-outline" : "button-soft"}
      disabled={!online || restore.isPending}
      onClick={() => restore.mutate(undefined)}
    >
      {S.restore}
    </button>
  ) : !p.used_up ? (
    <button
      type="button"
      className={wide ? "button-outline" : "button-soft"}
      disabled={!online || useUp.isPending}
      onClick={() => useUp.mutate(undefined)}
    >
      {S.useUp}
    </button>
  ) : null;

  return (
    <section className="page page-narrow stack">
      <TopBar backTo="/propagation?tab=seeds" backLabel={strings.pages.propagation} title={name} />
      {wide ? (
        <header className="page-head">
          <div className="page-head-main hero">
            <PlantIcon icon={iconOf(p.species_id)} photoUrl={p.photo_thumb} size={72} label={name} />
            <div className="hero-main">
              <div className="species-head-title">
                <h1 className="hero-title">{name}</h1>
                <HintBadge hint={p.hint} />
                {p.used_up && <Badge tone="plain">{S.usedUp}</Badge>}
              </div>
              {speciesLine && <div className="muted">{speciesLine}</div>}
              {age.length > 0 && <div className="muted small">{age.join(" · ")}</div>}
            </div>
          </div>
          <div className="page-head-actions">
            <button type="button" className="button-outline" onClick={() => setSheet("edit")}>
              {S.edit}
            </button>
            {!p.used_up && (
              <button type="button" className="button-primary" onClick={() => setSheet("sow")}>
                {S.sow}
              </button>
            )}
          </div>
        </header>
      ) : (
        <header className="stack-tight">
          <div className="hero packet-hero-phone">
            <PlantIcon icon={iconOf(p.species_id)} photoUrl={p.photo_thumb} size={72} label={name} />
            <div className="hero-main">
              <h1 className="hero-title">{name}</h1>
              {speciesLine && <div className="muted">{speciesLine}</div>}
            </div>
          </div>
          {(p.hint || p.used_up || age.length > 0) && (
            <div className="packet-phone-meta">
              <HintBadge hint={p.hint} />
              {p.used_up && <Badge tone="plain">{S.usedUp}</Badge>}
              {age.length > 0 && <span className="muted small">{age.join(" · ")}</span>}
            </div>
          )}
        </header>
      )}
      {p.photo_thumb && <img className="packet-photo" src={p.photo_thumb} alt={name} />}
      <div className="packet-stats">
        <div className="packet-stat">
          <b className="tabular">{packetCountText(p)}</b>
          <span className="muted small tabular">{S.usedIn(p.used, p.batches)}</span>
        </div>
        {p.germination_rate !== null && (
          <div className="packet-stat">
            <b className="tabular">{strings.propagation.percent(p.germination_rate)}</b>
            <span className="muted small">{S.cameUp(p.counted_batches)}</span>
          </div>
        )}
      </div>
      {!wide && !p.used_up && (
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
              const later = b.packet_linked_later;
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
                  chevron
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
            <div className="packet-detail-row">
              <dt>{S.fields.source}</dt>
              <dd>{p.source ?? "—"}</dd>
            </div>
            <div className="packet-detail-row">
              <dt>{S.fields.packed}</dt>
              <dd>{p.packed_on ? monthYear(p.packed_on) : "—"}</dd>
            </div>
            <div className="packet-detail-row">
              <dt>{S.fields.bought}</dt>
              <dd>{p.bought_on ? monthYear(p.bought_on) : "—"}</dd>
            </div>
            <div className="packet-detail-row">
              <dt>{S.seedLife}</dt>
              <dd>{sp?.seed_life_years ? S.years(sp.seed_life_years) : "—"}</dd>
            </div>
            {p.notes && (
              <div className="packet-detail-row packet-detail-block">
                <dt>{S.fields.notes}</dt>
                <dd>{p.notes}</dd>
              </div>
            )}
          </dl>
        </Card>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {errorText(error)}
        </p>
      )}
      {wide ? (
        <div className="batch-foot-actions">
          <button type="button" className="button-outline" onClick={() => setSheet("photo")}>
            {S.addPhoto}
          </button>
          {toggleUseUp}
          {p.batches === 0 && !confirmDelete && (
            <button type="button" className="button-danger" onClick={() => setConfirmDelete(true)}>
              {S.delete}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="header-actions">
            <button type="button" className="button-soft" onClick={() => setSheet("edit")}>
              {S.edit}
            </button>
            <button type="button" className="button-soft" onClick={() => setSheet("photo")}>
              {S.addPhoto}
            </button>
          </div>
          {toggleUseUp}
          {p.batches === 0 && !confirmDelete && (
            <button type="button" className="button-danger" onClick={() => setConfirmDelete(true)}>
              {S.delete}
            </button>
          )}
        </>
      )}
      {p.batches === 0 && confirmDelete && (
        <DeletePacketConfirm id={p.id} name={name} onCancel={() => setConfirmDelete(false)} />
      )}
      <PacketSheet open={sheet === "edit"} packet={p} title={S.editTitle} sub={name} onClose={() => setSheet(null)} />
      <BatchSheet
        open={sheet === "sow"}
        sub={name}
        vessels={(vessels.data ?? []).filter((v) => v.status === "active")}
        packetId={p.id}
        onClose={() => setSheet(null)}
      />
      <PhotoSheet
        open={sheet === "photo"}
        sub={name}
        ownerType="packet"
        ownerId={p.id}
        onClose={() => setSheet(null)}
      />
    </section>
  );
}

function DeletePacketConfirm({ id, name, onCancel }: { id: string; name: string; onCancel: () => void }) {
  const del = useSingleFlight(useDeletePacket(id));
  const navigate = useNavigate();
  const online = useOnline();
  return (
    <div className="card stack-tight">
      <p>{S.deleteAsk(name)}</p>
      {del.error && (
        <p className="form-error" role="alert">
          {errorText(del.error)}
        </p>
      )}
      <div className="packet-confirm-actions">
        <button type="button" className="button-soft" onClick={onCancel}>
          {strings.actions.cancel}
        </button>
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
      </div>
    </div>
  );
}
