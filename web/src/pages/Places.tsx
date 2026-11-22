import type { PlantView, SystemView } from "@hydrocore/shared";
import { Link } from "react-router";
import { useCreateLocation, useLocations, usePlants, useSpeciesIcons, useSystems } from "../api/queries";
import { TextField } from "../components/fields";
import { Icon } from "../components/icons";
import { Card, GroupHeader, PageTitle } from "../components/kit";
import { LidMap, type Occupant } from "../components/LidMap";
import { PlantIcon } from "../components/PlantIcon";
import { errorText, SaveForm } from "../components/SaveForm";
import { strings } from "../strings";

/** Plants per site key, for the lid maps. */
export function occupantsBySite(plants: PlantView[] | undefined, systemId: string, iconOf: ReturnType<typeof useSpeciesIcons>) {
  const out: Record<string, Occupant[]> = {};
  for (const p of plants ?? []) {
    if (p.placement?.type !== "site" || p.placement.system_id !== systemId) continue;
    (out[p.placement.site_key] ??= []).push({ id: p.id, name: p.name, icon: iconOf(p.species.id), photoUrl: p.photo_thumb });
  }
  return out;
}

function status(s: SystemView): { tone: "ok" | "warn"; text: string } {
  if (s.status === "commissioning") return { tone: "warn", text: strings.places.status.leakTest };
  if (s.leak_test?.stale) return { tone: "warn", text: strings.places.status.staleLeakTest };
  return { tone: "ok", text: strings.places.status.ok };
}

/** Uniform card: a 96 px square map, then four lined-up lines (UI design §6.4). */
function PlaceCard({ s, plants, iconOf }: { s: SystemView; plants: PlantView[] | undefined; iconOf: ReturnType<typeof useSpeciesIcons> }) {
  const occupants = occupantsBySite(plants, s.id, iconOf);
  const active = s.sites.filter((x) => x.status === "active").map((x) => x.site_key);
  const soil = s.type === "soil_pot";
  const here = (plants ?? []).filter((p) => p.placement?.type === "site" && p.placement.system_id === s.id);
  const st = status(s);
  const volume = s.reservoir?.volume_l ?? s.container?.volume_l;
  return (
    <Link to={`/systems/${s.id}`} className="place-card">
      <span className="place-card-pic">
        {soil ? (
          <span className="place-card-icons">
            {here.slice(0, 4).map((p) => (
              <PlantIcon key={p.id} icon={iconOf(p.species.id)} photoUrl={p.photo_thumb} label={p.name} />
            ))}
          </span>
        ) : (
          <LidMap layout={s.layout} keys={active} occupants={occupants} size="mini" />
        )}
      </span>
      <span className="place-card-text">
        <b className="ellipsis">{s.name}</b>
        <span className="ellipsis muted">
          {strings.systemTypes[s.type]}
          {volume ? ` · ${strings.places.litres(volume)}` : ""}
        </span>
        <span className="ellipsis muted tabular">{soil ? strings.places.plantCount(here.length) : strings.places.noReadings}</span>
        <span className={`ellipsis place-card-status tone-${st.tone}`}>{st.text}</span>
      </span>
    </Link>
  );
}

export function Places() {
  const locations = useLocations();
  const systems = useSystems();
  const plants = usePlants();
  const iconOf = useSpeciesIcons();
  const create = useCreateLocation();

  return (
    <section className="page stack">
      <PageTitle title={strings.pages.places} />
      {locations.error && <p className="form-error">{errorText(locations.error)}</p>}
      {locations.data?.length === 0 && <p className="muted">{strings.places.noRooms}</p>}
      {locations.data?.map((l) => {
        const here = systems.data?.filter((s) => s.location_id === l.id) ?? [];
        return (
          <div key={l.id}>
            <GroupHeader
              title={
                <Link to={`/places/${l.id}`} className="group-h-link">
                  {l.name}
                  <Icon name="forward" size={18} />
                </Link>
              }
              count={here.length}
            />
            <div className="place-cards">
              {here.map((s) => (
                <PlaceCard key={s.id} s={s} plants={plants.data} iconOf={iconOf} />
              ))}
              <Link to={`/systems/new?location_id=${l.id}`} className="button-soft place-add">
                {strings.places.addSystem}
              </Link>
            </div>
          </div>
        );
      })}
      <details className="kit-card kit-card-pad">
        <summary>{strings.places.addRoom}</summary>
        <SaveForm
          initial={{ name: "" }}
          canSubmit={(v) => v.name.trim() !== ""}
          onSave={(v) => create.mutateAsync({ name: v.name.trim() })}
          render={(v, set) => <TextField label={strings.places.roomName} value={v.name} onChange={(name) => set({ name })} />}
        />
      </details>
    </section>
  );
}
