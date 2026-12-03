import {
  DEFAULT_RECOVERY_DAYS,
  PLANT_ORIGINS,
  type PlacementTarget,
  type PlantOrigin,
  type PlantTracking,
  type SpeciesStage,
  startingStage,
  type WishView,
  wishName,
} from "@rhizel/shared";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { type SpeciesView, useCreatePlant, useSpeciesList } from "../api/queries";
import { useWish, wishIdFrom } from "../api/wishQueries";
import { useToday } from "../components/care/careWords";
import { PriceBox, priceOk, useSaveNewPrice } from "../components/costs/PriceField";
import { DateField } from "../components/DateField";
import { SelectField, TextArea, TextField } from "../components/fields";
import { PageTitle, Segmented, TopBar } from "../components/kit";
import { errorText, loadErrorText, SaveForm } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { SpotPicker } from "../components/SpotPicker";
import { commonOf, wishSpeciesId } from "../components/WishParts";
import { WishAlreadyGot, WishSpeciesHint } from "../components/WishSheet";
import { strings } from "../strings";
import { detourFor, endDetour } from "../wishDetour";
import { ParentPicker, SettleSwitch } from "./plant/modifiers";

type Draft = {
  name: string;
  speciesId: string;
  cultivar: string;
  origin: PlantOrigin;
  stage: SpeciesStage;
  /** null until picked, so it follows Settings' today when Settings finishes loading. */
  acquired: string | null;
  target: PlacementTarget | null;
  notes: string;
  parentId: string;
  /** null: the default for the origin (on for a division). */
  settling: boolean | null;
  tracking: PlantTracking;
  /** A bought plant's price, put after it is added. */
  price: string;
};

/** Direct route fallback (/plants/new, /plants/new?site=…): same form as AddPlantSheet. */
export function AddPlant() {
  const list = useSpeciesList();
  // Add as plant on a plant or cutting wish: ?wish=<id> (and ?species=<id> back from adding its species).
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const wishId = wishIdFrom(params.get("wish"));
  const wish = useWish(wishId);
  // A wish from the cached list shows the form even when its refetch fails (offline): the form says so on save.
  const error = list.error ?? (wish.data ? null : wish.error);
  const fromWish = !!wishId;
  const waiting = fromWish && !wish.data;
  const common = commonOf(list.data);
  const got = !!wish.data?.got_at;
  return (
    <section className="page page-narrow stack">
      {/* From a wish, back goes to the wishlist. */}
      <TopBar
        backTo={fromWish ? "/propagation?tab=wishlist" : "/plants"}
        backLabel={fromWish ? strings.pages.propagation : strings.pages.plants}
        title={strings.plants.add}
      />
      <PageTitle title={strings.plants.add} />
      {wish.data && <p className="muted">{strings.wishes.fromWish(wishName(wish.data, common))}</p>}
      {error && <p className="form-error">{errorText(error)}</p>}
      {!error && (!list.data || waiting) && <Skeleton kind="cards" rows={2} />}
      {wish.data && got && <WishAlreadyGot wish={wish.data} />}
      {list.data && !waiting && !got && list.data.length === 0 && <NoSpecies wish={wish.data} />}
      {list.data && list.data.length > 0 && !waiting && !got && (
        <div className="form-surface">
          <AddPlantForm
            species={list.data}
            siteId={params.get("site")}
            wish={wish.data}
            onSaved={(id) => navigate(`/plants/${id}`, { replace: true })}
          />
        </div>
      )}
    </section>
  );
}

/** Focused dialog for adding a plant from Plants or an empty system spot (UI design §11.1). */
export function AddPlantSheet({
  open,
  siteId = null,
  sub,
  onClose,
}: {
  open: boolean;
  siteId?: string | null;
  sub?: string;
  onClose: () => void;
}) {
  if (!open) return null;
  return <AddPlantDialog siteId={siteId} sub={sub} onClose={onClose} />;
}

function AddPlantDialog({ siteId, sub, onClose }: { siteId: string | null; sub?: string; onClose: () => void }) {
  const list = useSpeciesList();
  const navigate = useNavigate();
  if (list.error || !list.data) {
    return (
      <Sheet open size="wide" title={strings.plants.add} sub={sub} onClose={onClose}>
        {list.error ? <p className="form-error">{loadErrorText(list.error)}</p> : <Skeleton kind="rows" rows={4} />}
      </Sheet>
    );
  }
  return (
    <AddPlantForm
      species={list.data}
      siteId={siteId}
      onSaved={(id) => {
        onClose();
        navigate(`/plants/${id}`);
      }}
      renderLayout={(body, footer) => (
        <Sheet open size="wide" title={strings.plants.add} sub={sub} onClose={onClose} footer={footer}>
          {body}
        </Sheet>
      )}
    />
  );
}

/** No species yet: a plant needs one. From a wish, the hint offers its written species. */
function NoSpecies({ wish }: { wish?: WishView }) {
  if (wish && !wishSpeciesId(wish, [])) return <WishSpeciesHint wish={wish} back={`/plants/new?wish=${wish.id}`} />;
  return (
    <p className="muted">
      <Link to="/settings/species/new">{strings.species.add}</Link>
    </p>
  );
}

function AddPlantForm({
  species,
  siteId,
  wish,
  onSaved,
  renderLayout,
}: {
  species: SpeciesView[];
  siteId: string | null;
  wish?: WishView;
  onSaved: (id: string) => void;
  renderLayout?: (body: import("react").ReactNode, footer: import("react").ReactNode) => import("react").ReactNode;
}) {
  const create = useCreatePlant();
  const savePrice = useSaveNewPrice();
  const [params] = useSearchParams();
  // Back from the new-species detour: the species added there (else the fallback URL's ?species=).
  const handed = detourFor(useLocation().key);
  const fromDetour = wish && handed?.wishId === wish.id ? handed.species : undefined;
  const find = (id: string) => species.find((s) => s.id === id) ?? species[0]!;
  const known = (id: string | null | undefined) => (id && species.some((s) => s.id === id) ? id : null);
  const today = useToday();
  const common = (id: string) => find(id).names.common;
  // A wish with free text starts with no species: a plant needs a real one (design: wishlist).
  const speciesId =
    known(fromDetour) ??
    known(params.get("species")) ??
    (wish ? (known(wishSpeciesId(wish, species)) ?? "") : species[0]!.id);
  const origin: PlantOrigin = wish?.form === "cutting" ? "cutting" : "bought";
  const initial: Draft = {
    name: wish ? wishName(wish, common) : "",
    speciesId,
    cultivar: wish?.cultivar ?? "",
    origin,
    stage: startingStage(find(speciesId), origin),
    acquired: null,
    target: siteId ? { type: "site", id: siteId } : null,
    notes: wish?.notes ?? "",
    parentId: "",
    settling: null,
    tracking: "full",
    price: "",
  };
  const fromParent = (o: PlantOrigin) => o === "division" || o === "cutting";
  const settles = (d: Draft) =>
    d.tracking === "full" && fromParent(d.origin) && (d.settling ?? d.origin === "division");

  return (
    <SaveForm
      initial={initial}
      submitLabel={strings.actions.add}
      renderLayout={renderLayout}
      canSubmit={(d) => d.name.trim() !== "" && d.speciesId !== "" && (d.origin !== "bought" || priceOk(d.price))}
      onSave={async (d) => {
        const made = await create.mutateAsync({
          name: d.name.trim(),
          species_id: d.speciesId,
          ...(d.cultivar.trim() ? { cultivar: d.cultivar.trim() } : {}),
          origin: d.origin,
          stage: d.stage,
          acquired_at: d.acquired ?? today,
          target: d.target,
          ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
          ...(fromParent(d.origin) && d.parentId ? { parent_plant_id: d.parentId } : {}),
          ...(d.tracking === "display" ? { tracking: "display" as const } : {}),
          settling_in: settles(d),
          ...(wish ? { wish_id: wish.id } : {}),
        });
        // Only a bought plant has a price; a price typed before switching origin is dropped.
        if (d.origin === "bought") await savePrice({ type: "plant", id: made.id }, d.price, d.acquired ?? today);
        return made;
      }}
      onSaved={(p) => {
        endDetour();
        onSaved((p as { id: string }).id);
      }}
      render={(d, set) => {
        const sp = find(d.speciesId);
        // Species or origin changed → the stage follows startingStage again.
        const reStage = (next: Draft) => set({ ...next, stage: startingStage(find(next.speciesId), next.origin) });
        return (
          <>
            <div className="form-grid-2">
              <TextField label={strings.plants.name} required value={d.name} onChange={(name) => set({ ...d, name })} />
              <SelectField
                label={strings.plants.species}
                required
                value={d.speciesId}
                onChange={(speciesId) => reStage({ ...d, speciesId })}
              >
                {!d.speciesId && (
                  <option value="" disabled>
                    {strings.packets.fields.chooseSpecies}
                  </option>
                )}
                {species.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.names.latin ? `${s.names.common} (${s.names.latin})` : s.names.common}
                  </option>
                ))}
              </SelectField>
            </div>
            {wish && !d.speciesId && <WishSpeciesHint wish={wish} back={`/plants/new?wish=${wish.id}`} />}
            <div className="form-grid-2">
              <TextField
                label={strings.plants.cultivar}
                value={d.cultivar}
                onChange={(cultivar) => set({ ...d, cultivar })}
              />
              <DateField
                label={strings.plants.acquired}
                value={d.acquired ?? today}
                today={today}
                onChange={(acquired) => set({ ...d, acquired })}
              />
            </div>
            <div className="form-grid-2">
              <div className="field">
                <span className="field-label">{strings.plants.origin}</span>
                <Segmented
                  label={strings.plants.origin}
                  value={d.origin}
                  onChange={(origin) => reStage({ ...d, origin })}
                  options={PLANT_ORIGINS.map((o) => ({ value: o, label: strings.plants.origins[o] }))}
                />
              </div>
              {d.tracking === "full" && d.speciesId && (
                <SelectField
                  label={strings.plants.stage}
                  value={d.stage}
                  onChange={(stage) => set({ ...d, stage: stage as SpeciesStage })}
                >
                  {sp.stages.map((s) => (
                    <option key={s} value={s}>
                      {strings.stages[s] ?? s}
                    </option>
                  ))}
                </SelectField>
              )}
            </div>
            {d.origin === "bought" && <PriceBox value={d.price} onChange={(price) => set({ ...d, price })} />}
            {fromParent(d.origin) && (
              <ParentPicker value={d.parentId} onChange={(parentId) => set({ ...d, parentId })} />
            )}
            {d.tracking === "full" && (d.origin === "division" || d.origin === "cutting") && (
              <SettleSwitch
                origin={d.origin}
                days={sp.profiles.default?.recovery_days ?? DEFAULT_RECOVERY_DAYS}
                on={settles(d)}
                onChange={(settling) => set({ ...d, settling })}
              />
            )}
            <div className="field">
              <span className="field-label">{strings.lineage.tracking}</span>
              <Segmented
                label={strings.lineage.tracking}
                value={d.tracking}
                onChange={(tracking) => set({ ...d, tracking })}
                options={[
                  { value: "full" as const, label: strings.lineage.growing },
                  { value: "display" as const, label: strings.lineage.displayOnly },
                ]}
              />
              <small className="muted">{strings.lineage.trackingHint}</small>
            </div>
            <div className="form-section-box">
              <SpotPicker label={strings.plants.where} value={d.target} onChange={(target) => set({ ...d, target })} />
            </div>
            <TextArea label={strings.plants.notes} value={d.notes} onChange={(notes) => set({ ...d, notes })} />
            {wish && <small className="muted">{strings.wishes.savingMoves}</small>}
          </>
        );
      }}
    />
  );
}
