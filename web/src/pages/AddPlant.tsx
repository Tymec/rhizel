import {
  DEFAULT_RECOVERY_DAYS,
  effectiveProfile,
  type Location,
  type NewHome,
  PLANT_ORIGINS,
  type PlacementTarget,
  type PlantOrigin,
  type PlantTracking,
  type SpeciesStage,
  type SystemView,
  startingStage,
  type WishView,
  wishName,
} from "@rhizel/shared";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { type SpeciesView, useCreatePlant, useLocations, usePlants, useSpeciesList, useSystems } from "../api/queries";
import { useWish, wishIdFrom } from "../api/wishQueries";
import { useToday } from "../components/care/careWords";
import { PriceBox, priceOk, useSaveNewPrice } from "../components/costs/PriceField";
import { DateField } from "../components/DateField";
import { Fold } from "../components/Fold";
import { SelectField, TextArea, TextField } from "../components/fields";
import { Icon } from "../components/icons";
import { PageTitle, Segmented, TopBar } from "../components/kit";
import { errorText, loadErrorText, SaveForm } from "../components/SaveForm";
import { Sheet, SheetFooter } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { SpotPicker } from "../components/SpotPicker";
import { Switch } from "../components/Switch";
import type { Grows } from "../components/species/kindPresets";
import { growsFrom, ShortSpeciesForm } from "../components/species/ShortSpeciesForm";
import { SpeciesFind } from "../components/start/SpeciesFind";
import { commonOf, wishSpeciesId } from "../components/WishParts";
import { WishAlreadyGot, WishSpeciesHint } from "../components/WishSheet";
import { useExtras } from "../extras";
import { strings } from "../strings";
import { detourFor, endDetour } from "../wishDetour";
import { ParentPicker, SettleSwitch } from "./plant/modifiers";

type Draft = {
  name: string;
  /** The grower typed the name: it stops following the species. */
  nameEdited: boolean;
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
  /** Where it lives: a pot or jar made now, or a spot already set up. */
  home: "soil_pot" | "water_culture" | "setup";
  /** The room for a made pot; "" is a new room named roomName. */
  roomId: string;
  roomName: string;
  /** A bought plant's price, put after it is added. */
  price: string;
};

const LAST_ROOM = "rhizel.lastRoom";
const lastRoom = (): string | null => {
  try {
    return localStorage.getItem(LAST_ROOM);
  } catch {
    return null;
  }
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
  // "Not in the list" opens the new-kind step in place, as in the dialog; the plant form stays mounted, hidden.
  const [kind, setKind] = useState<NewKind | null>(null);
  const [arrived, setArrived] = useState<string | null>(null);
  const plantStep = useRef<HTMLDivElement>(null);
  const kindStep = useRef<HTMLDivElement>(null);
  useStepFocus(kind, arrived, plantStep, kindStep);
  return (
    <section className="page page-narrow stack">
      {/* From a wish, back goes to the wishlist. */}
      <TopBar
        backTo={fromWish ? "/propagation?tab=wishlist" : "/plants"}
        backLabel={fromWish ? strings.pages.propagation : strings.pages.plants}
        title={strings.plants.add}
      />
      <PageTitle title={kind ? strings.kinds.title : strings.plants.add} />
      {wish.data && !kind && <p className="muted">{strings.wishes.fromWish(wishName(wish.data, common))}</p>}
      {error && <p className="form-error">{errorText(error)}</p>}
      {!error && (!list.data || waiting) && <Skeleton kind="cards" rows={2} />}
      {wish.data && got && <WishAlreadyGot wish={wish.data} />}
      {list.data && !waiting && !got && list.data.length === 0 && <NoSpecies wish={wish.data} />}
      {list.data && list.data.length > 0 && !waiting && !got && (
        <>
          <div className="form-surface" ref={plantStep} hidden={!!kind}>
            <AddPlantForm
              species={list.data}
              siteId={params.get("site")}
              wish={wish.data}
              onSaved={(id) => navigate(`/plants/${id}`, { replace: true })}
              onNewKind={(typed, grows) => {
                setArrived(null);
                setKind({ typed, grows });
              }}
              arrivedKind={arrived}
              onArrived={() => setArrived(null)}
            />
          </div>
          {kind && (
            <div className="form-surface" ref={kindStep}>
              <ShortSpeciesForm
                common={kind.typed}
                grows={kind.grows}
                onDone={(made) => {
                  setArrived(made.id);
                  setKind(null);
                }}
                // Back and Add kind share one row, as in the dialog.
                renderLayout={(kindBody, kindFooter) => (
                  <>
                    {kindBody}
                    <div className="kind-foot kind-foot-page">{kindFooter}</div>
                  </>
                )}
                extraActions={
                  <button type="button" className="button-outline" onClick={() => setKind(null)}>
                    {strings.actions.back}
                  </button>
                }
              />
            </div>
          )}
        </>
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

/** The two steps: the plant, and (from "Not in the list") a new kind. The plant form stays mounted, hidden. */
type NewKind = { typed: string; grows: Grows };

/**
 * Each step starts on its first field (a Sheet only does it when it opens). A kind just added is applied first
 * (the plant form swaps "What is it?" for the picked kind), so focus waits until `arrived` is cleared.
 */
function useStepFocus(
  kind: NewKind | null,
  arrived: string | null,
  plantStep: RefObject<HTMLDivElement | null>,
  kindStep: RefObject<HTMLDivElement | null>,
) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!kind && arrived) return;
    (kind ? kindStep : plantStep).current?.querySelector<HTMLElement>("input, textarea, select")?.focus();
  }, [kind, arrived, plantStep, kindStep]);
}

function AddPlantDialog({ siteId, sub, onClose }: { siteId: string | null; sub?: string; onClose: () => void }) {
  const list = useSpeciesList();
  const navigate = useNavigate();
  const [kind, setKind] = useState<NewKind | null>(null);
  /** The kind just added, until the plant form has picked it up. */
  const [arrived, setArrived] = useState<string | null>(null);
  const plantStep = useRef<HTMLDivElement>(null);
  const kindStep = useRef<HTMLDivElement>(null);
  useStepFocus(kind, arrived, plantStep, kindStep);
  if (list.error || !list.data) {
    return (
      <Sheet open title={strings.plants.add} sub={sub} onClose={onClose}>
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
      onNewKind={(typed, grows) => {
        setArrived(null);
        setKind({ typed, grows });
      }}
      arrivedKind={arrived}
      onArrived={() => setArrived(null)}
      renderLayout={(body, footer) => (
        <Sheet
          open
          title={kind ? strings.kinds.title : strings.plants.add}
          sub={kind ? undefined : sub}
          back={
            kind && (
              <button type="button" className="link-button sheet-back" onClick={() => setKind(null)}>
                <Icon name="back" size={16} />
                {strings.plants.add}
              </button>
            )
          }
          // On the kind step, Escape, the scrim and Close step back to the plant: only the plant step closes the dialog.
          onClose={kind ? () => setKind(null) : onClose}
          footer={kind ? undefined : footer}
        >
          <div ref={plantStep} hidden={!!kind}>
            {body}
          </div>
          {kind && (
            <div ref={kindStep}>
              <ShortSpeciesForm
                common={kind.typed}
                grows={kind.grows}
                onDone={(made) => {
                  setArrived(made.id);
                  setKind(null);
                }}
                renderLayout={(kindBody, kindFooter) => (
                  <>
                    {kindBody}
                    <SheetFooter>
                      <div className="kind-foot">{kindFooter}</div>
                    </SheetFooter>
                  </>
                )}
                extraActions={
                  <button type="button" className="button-outline" onClick={() => setKind(null)}>
                    {strings.actions.back}
                  </button>
                }
              />
            </div>
          )}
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

function AddPlantForm(props: FormProps) {
  const rooms = useLocations();
  if (rooms.isPending) return <Skeleton kind="rows" rows={4} />;
  // A failed load is not "no rooms": the first-run form would make a new "Home" beside the grower's own rooms.
  if (rooms.isError || !rooms.data) {
    const body = (
      <div className="stack">
        <p className="form-error" role="alert">
          {loadErrorText(rooms.error)}
        </p>
        <button type="button" className="button-main" onClick={() => rooms.refetch()}>
          {strings.actions.tryAgain}
        </button>
      </div>
    );
    return props.renderLayout ? props.renderLayout(body, null) : body;
  }
  return <AddPlantFields {...props} rooms={rooms.data} />;
}

type FormProps = {
  species: SpeciesView[];
  siteId: string | null;
  wish?: WishView;
  onSaved: (id: string) => void;
  /** "Not in the list" opens the new-kind step in place, with what was typed and where the plant lives. */
  onNewKind: (typed: string, grows: Grows) => void;
  /** The kind that step just added: this form picks it (once it is in the list) and says so. */
  arrivedKind?: string | null;
  onArrived?: () => void;
  renderLayout?: (body: import("react").ReactNode, footer: import("react").ReactNode) => import("react").ReactNode;
};

function AddPlantFields({
  species,
  siteId,
  wish,
  rooms,
  onSaved,
  onNewKind,
  arrivedKind,
  onArrived,
  renderLayout,
}: FormProps & { rooms: Location[] }) {
  const create = useCreatePlant();
  const savePrice = useSaveNewPrice();
  const { costs } = useExtras();
  const [params] = useSearchParams();
  // Back from a wish's new-kind detour (WishSpeciesHint): the kind added there (else the fallback URL's ?species=).
  const handed = detourFor(useLocation().key);
  const fromDetour = handed && handed.wishId === (wish?.id ?? "") ? handed.species : undefined;
  const find = (id: string) => species.find((s) => s.id === id) ?? species[0]!;
  const known = (id: string | null | undefined) => (id && species.some((s) => s.id === id) ? id : null);
  const today = useToday();
  const common = (id: string) => find(id).names.common;
  // What the grower already has, most plants first: the suggestions before anything is typed.
  const plants = usePlants();
  const systems = useSystems().data;
  const counts = new Map<string, number>();
  for (const p of plants.data ?? []) counts.set(p.species.id, (counts.get(p.species.id) ?? 0) + 1);
  const grown = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  // A wish with free text starts with no species: a plant needs a real one (design: wishlist).
  const speciesId =
    known(fromDetour) ?? known(params.get("species")) ?? (wish ? (known(wishSpeciesId(wish, species)) ?? "") : "");
  const origin: PlantOrigin = wish?.form === "cutting" ? "cutting" : "bought";
  const initial: Draft = {
    name: wish ? wishName(wish, common) : speciesId ? common(speciesId) : "",
    nameEdited: !!wish,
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
    home: siteId ? "setup" : "soil_pot",
    roomId: rooms.find((r) => r.id === lastRoom())?.id ?? rooms[0]?.id ?? "",
    roomName: rooms.length === 0 ? strings.shortAdd.home : "",
    price: "",
  };
  const newHome = (d: Draft): NewHome => ({
    kind: d.home === "water_culture" ? "water_culture" : "soil_pot",
    ...(d.roomId ? { location_id: d.roomId } : { room_name: d.roomName.trim() }),
  });
  const reminder = (d: Draft, sp: SpeciesView): string | null => {
    if (d.home === "setup" || !d.speciesId) return null;
    if (d.home === "water_culture") return strings.shortAdd.reminders("water_change", 7);
    const days = effectiveProfile(sp, d.stage).water_every_days?.[0] ?? 7;
    return strings.shortAdd.reminders("water", days);
  };
  const fromParent = (o: PlantOrigin) => o === "division" || o === "cutting";
  const settles = (d: Draft) =>
    d.tracking === "full" && fromParent(d.origin) && (d.settling ?? d.origin === "division");

  return (
    <SaveForm
      initial={initial}
      submitLabel={strings.shortAdd.submit}
      renderLayout={renderLayout}
      canSubmit={(d) =>
        d.name.trim() !== "" &&
        d.speciesId !== "" &&
        (d.origin !== "bought" || priceOk(d.price)) &&
        (d.home === "setup" || d.roomId !== "" || d.roomName.trim() !== "")
      }
      onSave={async (d) => {
        const made = await create.mutateAsync({
          name: d.name.trim(),
          species_id: d.speciesId,
          ...(d.cultivar.trim() ? { cultivar: d.cultivar.trim() } : {}),
          origin: d.origin,
          stage: d.stage,
          acquired_at: d.acquired ?? today,
          ...(d.home === "setup" ? { target: d.target } : { new_home: newHome(d) }),
          ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
          ...(fromParent(d.origin) && d.parentId ? { parent_plant_id: d.parentId } : {}),
          ...(d.tracking === "display" ? { tracking: "display" as const } : {}),
          settling_in: settles(d),
          ...(wish ? { wish_id: wish.id } : {}),
        });
        if (d.home !== "setup" && d.roomId) {
          try {
            localStorage.setItem(LAST_ROOM, d.roomId);
          } catch {
            // Private mode: the first room is the fallback.
          }
        }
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
            <SpeciesFind
              species={species}
              value={d.speciesId}
              grown={grown}
              onPick={(speciesId) => {
                onArrived?.(); // a pick by hand wins over a kind that was still waiting to be applied
                reStage({
                  ...d,
                  speciesId,
                  name: !d.nameEdited && speciesId ? common(speciesId) : d.name,
                });
              }}
              onNotInList={(typed) => onNewKind(typed, growsFrom(growsOf(d, systems)))}
            />
            {arrivedKind && species.some((s) => s.id === arrivedKind) && (
              <ApplyKind
                id={arrivedKind}
                apply={(id) => {
                  reStage({ ...d, speciesId: id, name: d.nameEdited ? d.name : common(id) });
                  onArrived?.();
                }}
              />
            )}
            <TextField
              label={strings.shortAdd.name}
              required
              hint={d.speciesId ? strings.shortAdd.nameHint : undefined}
              value={d.name}
              onChange={(name) => set({ ...d, name, nameEdited: true })}
            />
            {wish && !d.speciesId && <WishSpeciesHint wish={wish} back={`/plants/new?wish=${wish.id}`} />}
            <WhereLives d={d} set={set} rooms={rooms} />
            <Fold
              className="fold-form"
              label={strings.shortAdd.moreDetails}
              meta={strings.shortAdd.moreDetailsSub(costs)}
            >
              <div className="stack">
                <div className="field">
                  <span className="field-label">{strings.plants.origin}</span>
                  <Segmented
                    label={strings.plants.origin}
                    value={d.origin}
                    onChange={(origin) => reStage({ ...d, origin })}
                    options={PLANT_ORIGINS.map((o) => ({ value: o, label: strings.plants.origins[o] }))}
                  />
                </div>
                <div className="form-grid-2">
                  <DateField
                    label={strings.plants.acquired}
                    value={d.acquired ?? today}
                    today={today}
                    onChange={(acquired) => set({ ...d, acquired })}
                  />
                  {d.origin === "bought" && <PriceBox value={d.price} onChange={(price) => set({ ...d, price })} />}
                </div>
                {fromParent(d.origin) && (
                  <ParentPicker value={d.parentId} onChange={(parentId) => set({ ...d, parentId })} />
                )}
                <TextField
                  label={strings.plants.cultivar}
                  value={d.cultivar}
                  onChange={(cultivar) => set({ ...d, cultivar })}
                />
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
                {d.tracking === "full" && (d.origin === "division" || d.origin === "cutting") && (
                  <SettleSwitch
                    origin={d.origin}
                    days={sp.profiles.default?.recovery_days ?? DEFAULT_RECOVERY_DAYS}
                    on={settles(d)}
                    onChange={(settling) => set({ ...d, settling })}
                  />
                )}
                <div className="switch-row">
                  <span className="switch-row-text">
                    <b>{strings.shortAdd.justForLooks}</b>
                    <small className="muted">{strings.shortAdd.justForLooksSub}</small>
                  </span>
                  <Switch
                    label={strings.shortAdd.justForLooks}
                    on={d.tracking === "display"}
                    onChange={(on) => set({ ...d, tracking: on ? "display" : "full" })}
                  />
                </div>
                <TextArea label={strings.plants.notes} value={d.notes} onChange={(notes) => set({ ...d, notes })} />
              </div>
            </Fold>
            {reminder(d, sp) && <p className="muted small">{reminder(d, sp)}</p>}
            {wish && <small className="muted">{strings.wishes.savingMoves}</small>}
          </>
        );
      }}
    />
  );
}

/** Where the kind will grow, for the new-kind form: a jar of water or a pot of soil. */
const growsOf = (d: Draft, systems: SystemView[] | undefined): "water" | "soil" => {
  if (d.home === "water_culture") return "water";
  if (d.home === "setup" && d.target?.type === "site") {
    const at = systems?.find((s) => s.sites.some((x) => x.id === d.target?.id));
    // A system that holds water (not a soil pot) grows in water, so pH and EC are there; unknown stays soil.
    if (at && at.type !== "soil_pot") return "water";
  }
  return "soil";
};

/** Runs `apply` once when it mounts: the plant form takes the kind that was just added. */
function ApplyKind({ id, apply }: { id: string; apply: (id: string) => void }) {
  const run = useRef(apply);
  run.current = apply;
  useEffect(() => run.current(id), [id]);
  return null;
}

function WhereLives({ d, set, rooms }: { d: Draft; set: (d: Draft) => void; rooms: Location[] }) {
  const S = strings.shortAdd;
  const homes = [
    { value: "soil_pot", title: S.soil, sub: S.soilSub },
    { value: "water_culture", title: S.water, sub: S.waterSub },
    { value: "setup", title: S.setUp, sub: S.setUpSub },
  ] as const;
  const newRoom = rooms.length === 0 || d.roomId === "";
  // Nothing is set up on an install without a room: the third choice would only say "Add a room on Spaces first."
  const shownHomes = homes.filter((h) => h.value !== "setup" || rooms.length > 0 || d.home === "setup");
  return (
    <>
      <div className="stack-tight">
        <span className="field-label">{S.where}</span>
        <div className="picker-cards start-homes" role="radiogroup" aria-label={S.where}>
          {shownHomes.map((h) => (
            <button
              key={h.value}
              type="button"
              role="radio"
              aria-checked={d.home === h.value}
              className="picker-card"
              onClick={() => set({ ...d, home: h.value })}
            >
              <span className="picker-card-text">
                <b>{h.title}</b>
                <small className="muted">{h.sub}</small>
              </span>
            </button>
          ))}
        </div>
      </div>
      {d.home === "setup" && (
        <div className="form-section-box">
          <SpotPicker label={strings.plants.where} value={d.target} onChange={(target) => set({ ...d, target })} />
        </div>
      )}
      {d.home !== "setup" && (
        <div className="stack-tight">
          {rooms.length > 0 && (
            <>
              <span className="field-label">{S.room}</span>
              <div className="picker-chips start-chips" role="radiogroup" aria-label={S.room}>
                {rooms.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    role="radio"
                    aria-checked={d.roomId === r.id}
                    className="picker-chip"
                    onClick={() => set({ ...d, roomId: r.id })}
                  >
                    {r.name}
                  </button>
                ))}
                <button
                  type="button"
                  role="radio"
                  aria-checked={d.roomId === ""}
                  className="picker-chip"
                  onClick={() => set({ ...d, roomId: "" })}
                >
                  + {S.newRoom}
                </button>
              </div>
            </>
          )}
          {newRoom && (
            <TextField
              label={rooms.length === 0 ? S.room : S.newRoom}
              required
              // Mounted by tapping "+ New room": the name is what comes next.
              autoFocus={rooms.length > 0}
              value={d.roomName}
              onChange={(roomName) => set({ ...d, roomName })}
            />
          )}
        </div>
      )}
    </>
  );
}
