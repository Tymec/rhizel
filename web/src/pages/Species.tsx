import {
  LIGHT_LEVELS,
  PLANT_ICONS,
  type PlantIconName,
  type Profile,
  type Range,
  SPECIES_KINDS,
  SPECIES_STAGES,
  type Species,
  SpeciesSchema,
} from "@rhizel/shared";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { useDeleteMarketPrice, useMarketPrices, useSetMarketPrice } from "../api/costQueries";
import { type SpeciesView, useSaveSpecies, useSpecies, useSpeciesList } from "../api/queries";
import { useToday } from "../components/care/careWords";
import { longDay, shortDay } from "../components/costs/rangeWords";
import { NumberField, num, SelectField, str, TextArea, TextField } from "../components/fields";
import { Icon, PlantGlyph } from "../components/icons";
import { Badge, Card, PageTitle, Row, TopBar } from "../components/kit";
import { PlantIcon } from "../components/PlantIcon";
import { loadErrorText, SaveForm } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { currencySign, formatUnitPrice, parseUnitPrice, unitPriceInput, useCurrency } from "../money";
import { safeBack, withParam } from "../safeBack";
import { strings } from "../strings";
import { handSpecies, isDetour } from "../wishDetour";

const RANGE_METRICS = ["ph", "ec", "water_c", "water_every_days", "humidity_pct"] as const;
type RangeMetric = (typeof RANGE_METRICS)[number];

// ---------------------------------------------------------------------------------- list

export function SpeciesList() {
  const list = useSpeciesList();
  return (
    <>
      <div className="nodes-intro-row">
        <p className="muted settings-intro">{strings.settings.hints.species}</p>
        <Link className="link-button settings-add" to="/settings/species/new">
          <Icon name="plus" size={16} />
          {strings.actions.add}
        </Link>
      </div>
      {list.error && <p className="form-error">{loadErrorText(list.error)}</p>}
      {list.data && (
        <Card>
          {list.data.map((s) => (
            <Row
              key={s.id}
              to={`/settings/species/${s.id}`}
              lead={<PlantIcon icon={s.icon} label={s.names.common} />}
              title={
                <>
                  {s.names.common} <Badges s={s} />
                </>
              }
              sub={s.names.latin ? <em>{s.names.latin}</em> : undefined}
              chevron
            />
          ))}
        </Card>
      )}
    </>
  );
}

function Badges({ s }: { s: SpeciesView }) {
  return (
    <>
      {s.source === "builtin" && <Badge tone="plain">{strings.species.builtin}</Badge>}
      {s.edited && <Badge tone="ok">{strings.species.edited}</Badge>}
    </>
  );
}

// ---------------------------------------------------------------------------------- detail

const fmtRange = (r?: Range) => (r ? `${r[0]}–${r[1]}` : strings.species.none);

function ProfileTable({ species }: { species: Species }) {
  const keys = ["default", ...species.stages].filter((k) => species.profiles[k]);
  return (
    <div className="stack">
      {keys.map((k) => {
        const p = species.profiles[k]!;
        return (
          <div key={k} className="card">
            <h3>{strings.species.profileFor(k)}</h3>
            <dl className="dl">
              {RANGE_METRICS.filter((m) => p[m]).map((m) => (
                <div key={m}>
                  <dt>{strings.species.metrics[m]}</dt>
                  <dd>{fmtRange(p[m])}</dd>
                </div>
              ))}
              {p.fertilize_every_days && (
                <div>
                  <dt>{strings.species.fertilizeEvery}</dt>
                  <dd>{p.fertilize_every_days}</dd>
                </div>
              )}
              {p.light && (
                <div>
                  <dt>{strings.species.light}</dt>
                  <dd>{strings.species.lights[p.light]}</dd>
                </div>
              )}
            </dl>
            {p.notes && <p className="muted small">{p.notes}</p>}
          </div>
        );
      })}
    </div>
  );
}

export function SpeciesDetail() {
  const { id = "" } = useParams();
  const species = useSpecies(id);
  const [editing, setEditing] = useState(false);
  if (!species.data)
    return species.error ? <p className="page muted">{loadErrorText(species.error)}</p> : <Skeleton kind="page" />;
  const s = species.data;
  return (
    <section className="page page-narrow stack">
      <TopBar backTo="/settings/species" backLabel={strings.species.title} title={s.names.common} />
      <header className="page-head">
        <div className="page-head-main">
          <div className="species-head-title">
            <h1>{s.names.common}</h1>
            <Badges s={s} />
          </div>
          {s.names.latin && <p className="muted latin">{s.names.latin}</p>}
          <p className="muted small">
            {strings.species.kind}: {strings.species.kinds[s.kind]} · {strings.species.stages}:{" "}
            {s.stages.map((x) => strings.stages[x] ?? x).join(", ")}
            {s.seed_life_years ? ` · ${strings.packets.seedLife}: ${strings.packets.years(s.seed_life_years)}` : ""}
          </p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="button-outline" onClick={() => setEditing(true)}>
            {strings.actions.edit}
          </button>
        </div>
      </header>
      <ProfileTable species={s} />
      <MarketPriceCard speciesId={s.id} name={s.names.common} />
      {editing && (
        <SpeciesForm
          existing={s}
          onDone={() => setEditing(false)}
          renderLayout={(body, footer) => (
            <Sheet
              open
              size="wide"
              title={strings.actions.edit}
              sub={s.names.common}
              onClose={() => setEditing(false)}
              footer={footer}
            >
              {body}
            </Sheet>
          )}
        />
      )}
    </section>
  );
}

const K = strings.costs.market;
const box = (v: number | null | undefined) => (v == null ? "" : unitPriceInput(v));
const parse = (t: string) => (t.trim() === "" ? null : (parseUnitPrice(t) ?? undefined));
const bad = (v: number | null | undefined) => v === undefined || (v !== null && v > 100000);

/**
 * The species' average market price, which values its harvests. A change saves on blur as a new price from today;
 * older harvests keep the price of their day. Clearing both boxes takes back a price set today.
 */
function MarketPriceCard({ speciesId, name }: { speciesId: string; name: string }) {
  const prices = useMarketPrices(speciesId);
  const set = useSetMarketPrice(speciesId);
  const del = useDeleteMarketPrice(speciesId);
  const today = useToday();
  const toast = useToast();
  const currency = useCurrency();
  const rows = prices.data ?? [];
  const now = rows[0];
  const savedKg = now?.per_kg ?? null;
  const savedPiece = now?.per_piece ?? null;
  // Each box: null while untouched (it shows the saved price), else what the grower typed.
  const [kgTyped, setKgTyped] = useState<string | null>(null);
  const [pieceTyped, setPieceTyped] = useState<string | null>(null);
  // A box goes back to showing the saved price only once that price is what it holds, so a refetch after saving
  // one box never wipes what is being typed in the other.
  useEffect(() => {
    setKgTyped((t) => (t !== null && parse(t) === savedKg ? null : t));
  }, [savedKg]);
  useEffect(() => {
    setPieceTyped((t) => (t !== null && parse(t) === savedPiece ? null : t));
  }, [savedPiece]);
  const kg = kgTyped ?? box(savedKg);
  const piece = pieceTyped ?? box(savedPiece);
  const kgValue = parse(kg);
  const pieceValue = parse(piece);
  const done = { onError: () => toast.show(strings.costs.price.notSaved) };
  // A blur while a save is on its way queues one more save, run with the boxes as they are once it settles.
  const [queued, setQueued] = useState(false);
  const busy = set.isPending || del.isPending;
  const save = () => {
    if (!prices.data) return;
    if (busy) {
      setQueued(true);
      return;
    }
    // A box that doesn't hold a price yet (half-typed) keeps the saved one.
    const k = bad(kgValue) ? savedKg : (kgValue ?? null);
    const p = bad(pieceValue) ? savedPiece : (pieceValue ?? null);
    if (k === savedKg && p === savedPiece) return;
    if (k === null && p === null) {
      // There is no "no price from today": only a price set today can be taken back.
      if (now?.from_on === today) del.mutate(now.id, done);
      else {
        setKgTyped(null);
        setPieceTyped(null);
      }
      return;
    }
    set.mutate({ from_on: today, ...(k !== null ? { per_kg: k } : {}), ...(p !== null ? { per_piece: p } : {}) }, done);
  };
  const saveNow = useRef(save);
  saveNow.current = save;
  useEffect(() => {
    if (!queued || busy) return;
    setQueued(false);
    saveNow.current();
  }, [queued, busy]);
  const unit = (v: number | null, of: (s: string) => string) => (v == null ? null : of(formatUnitPrice(v, currency)));
  return (
    <section className="stack-tight" aria-label={K.average}>
      <div className="section-h">
        <h2>{K.average}</h2>
        <span className="muted small">{name}</span>
      </div>
      <div className="kit-card costs-card stack-tight">
        {prices.error && <p className="form-error">{loadErrorText(prices.error)}</p>}
        <div className="money-two">
          <TextField
            label={K.perKg}
            inputMode="decimal"
            placeholder={strings.costs.price.optional}
            unit={currencySign(currency)}
            value={kg}
            invalid={bad(kgValue)}
            hint={bad(kgValue) ? strings.costs.price.bad : undefined}
            onChange={setKgTyped}
            onBlur={save}
          />
          <TextField
            label={K.perPiece}
            inputMode="decimal"
            placeholder={strings.costs.price.optional}
            unit={currencySign(currency)}
            value={piece}
            invalid={bad(pieceValue)}
            hint={bad(pieceValue) ? strings.costs.price.bad : undefined}
            onChange={setPieceTyped}
            onBlur={save}
          />
        </div>
        {rows.length > 1 && (
          <ul className="money-history" data-testid="market-history">
            {rows.slice(1).map((r, i) => (
              <li key={r.id}>
                <span className="muted">{strings.costs.settings.before(longDay(rows[i]!.from_on))}</span>
                <span className="tabular">
                  {[unit(r.per_kg, K.perKgShort), unit(r.per_piece, K.perPieceShort)].filter(Boolean).join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        )}
        <small className="muted">{now ? K.hint(shortDay(now.from_on)) : K.hintNew}</small>
      </div>
    </section>
  );
}

export function NewSpecies() {
  // From adding a wish as a packet or plant: ?common= fills the name. Opened from the form (location state), leaving
  // goes back through history (Back here and Save both land on the form); opened directly, ?back= is where to go
  // (same-app paths only).
  const [params] = useSearchParams();
  const back = safeBack(params.get("back"));
  const detour = isDetour(useLocation().state);
  const navigate = useNavigate();
  return (
    <section className="page page-narrow stack">
      {back ? (
        <div className="top-bar">
          <Link
            to={back}
            replace
            className="top-bar-back"
            onClick={(e) => {
              if (!detour) return;
              e.preventDefault();
              navigate(-1);
            }}
          >
            <Icon name="back" size={20} />
            {strings.actions.back}
          </Link>
        </div>
      ) : (
        <TopBar backTo="/settings/species" backLabel={strings.species.title} title={strings.species.add} />
      )}
      <PageTitle title={strings.species.add} />
      <div className="form-surface">
        <SpeciesForm common={params.get("common") ?? ""} back={back} detour={detour} />
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------- form

type ProfileDraft = {
  ranges: Record<RangeMetric, [string, string]>;
  fertilize_every_days: string;
  light: string;
  notes: string;
};
type Draft = {
  common: string;
  latin: string;
  kind: string;
  icon: PlantIconName;
  stages: string[];
  profiles: Record<string, ProfileDraft>;
  seedLife: string;
  harvest: boolean;
};

const emptyProfile = (): ProfileDraft => ({
  ranges: Object.fromEntries(RANGE_METRICS.map((m) => [m, ["", ""]])) as ProfileDraft["ranges"],
  fertilize_every_days: "",
  light: "",
  notes: "",
});

function profileDraft(p: Profile | undefined): ProfileDraft {
  const d = emptyProfile();
  if (!p) return d;
  for (const m of RANGE_METRICS) if (p[m]) d.ranges[m] = [str(p[m]![0]), str(p[m]![1])];
  return { ...d, fertilize_every_days: str(p.fertilize_every_days), light: p.light ?? "", notes: p.notes ?? "" };
}

function toDraft(s?: Species, common = ""): Draft {
  const keys = ["default", ...SPECIES_STAGES];
  return {
    common: s?.names.common ?? common,
    latin: s?.names.latin ?? "",
    kind: s?.kind ?? "hydro",
    icon: s?.icon ?? "seedling",
    stages: s?.stages ?? ["seedling", "vegetative"],
    profiles: Object.fromEntries(keys.map((k) => [k, profileDraft(s?.profiles[k])])),
    seedLife: str(s?.seed_life_years),
    harvest: s?.harvest !== false,
  };
}

/** "Basil (Genovese)" → "basil-genovese" */
const slugify = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

function toProfile(d: ProfileDraft): Profile | undefined {
  const p: Record<string, unknown> = {};
  for (const m of RANGE_METRICS) {
    const [lo, hi] = d.ranges[m];
    if (lo.trim() !== "" || hi.trim() !== "") p[m] = [num(lo), num(hi)];
  }
  if (d.fertilize_every_days.trim()) p.fertilize_every_days = num(d.fertilize_every_days);
  if (d.light) p.light = d.light;
  if (d.notes.trim()) p.notes = d.notes.trim();
  return Object.keys(p).length ? (p as Profile) : undefined;
}

function toSpecies(d: Draft, id: string) {
  const stages = SPECIES_STAGES.filter((s) => d.stages.includes(s)); // keep the canonical order
  const profiles: Record<string, Profile> = {};
  for (const k of ["default", ...stages]) {
    const p = toProfile(d.profiles[k]!);
    if (p) profiles[k] = p;
  }
  return SpeciesSchema.safeParse({
    id,
    names: { common: d.common.trim(), ...(d.latin.trim() ? { latin: d.latin.trim() } : {}) },
    kind: d.kind,
    stages,
    profiles,
    icon: d.icon,
    // Cleared on purpose is null, so the built-in value isn't filled back in.
    seed_life_years: d.seedLife.trim() ? num(d.seedLife) : null,
    // Always sent: a missing key keeps the stored value, so a yes could never switch it back on.
    harvest: d.harvest,
  });
}

function SpeciesForm({
  existing,
  common,
  back,
  detour = false,
  onDone,
  renderLayout,
}: {
  existing?: SpeciesView;
  common?: string;
  back?: string | null;
  /** Opened from a wish's form: done goes back to it with the species (wishDetour). */
  detour?: boolean;
  onDone?: () => void;
  renderLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const save = useSaveSpecies(existing?.id);
  const list = useSpeciesList();
  const navigate = useNavigate();
  const idFor = (d: Draft) => existing?.id ?? slugify(d.common);
  // A new species whose id is taken (the detour's name may be added already): offer the one there is.
  const clash = (d: Draft) => (existing ? undefined : list.data?.find((s) => s.id === idFor(d)));
  const goTo = (id: string) => (back && withParam(back, "species", id)) || `/settings/species/${id}`;
  /** Done with this species: back to the wish's form through history, else to `back` (or the species' page). */
  const finish = (id: string) => {
    if (detour) {
      handSpecies(id);
      navigate(-1);
    } else navigate(goTo(id), { replace: true });
  };

  return (
    <SaveForm
      initial={toDraft(existing, common)}
      renderLayout={renderLayout}
      canSubmit={(d) => toSpecies(d, idFor(d)).success && !clash(d)}
      onSave={(d) => save.mutateAsync(toSpecies(d, idFor(d)).data!)}
      onSaved={(v) => {
        if (onDone) onDone();
        else finish((v as SpeciesView).id);
      }}
      render={(d, set) => {
        const parsed = toSpecies(d, idFor(d));
        const firstIssue = parsed.success ? null : parsed.error.issues[0];
        const taken = clash(d);
        return (
          <>
            <div className="form-grid-2">
              <TextField
                label={strings.species.commonName}
                required
                value={d.common}
                onChange={(common) => set({ ...d, common })}
              />
              <TextField label={strings.species.latinName} value={d.latin} onChange={(latin) => set({ ...d, latin })} />
            </div>
            {taken && (
              <p className="form-error" role="status">
                {strings.species.exists}{" "}
                <Link
                  to={goTo(taken.id)}
                  replace={!!back}
                  onClick={(e) => {
                    if (!detour) return;
                    e.preventDefault();
                    finish(taken.id);
                  }}
                >
                  {strings.species.pickExisting(taken.names.common)}
                </Link>
              </p>
            )}
            <IconPicker value={d.icon} onChange={(icon) => set({ ...d, icon })} />
            <div className="form-grid-2">
              <SelectField label={strings.species.kind} value={d.kind} onChange={(kind) => set({ ...d, kind })}>
                {SPECIES_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {strings.species.kinds[k]}
                  </option>
                ))}
              </SelectField>
              <NumberField
                label={strings.species.seedLife}
                hint={strings.species.seedLifeHint}
                value={d.seedLife}
                onChange={(seedLife) => set({ ...d, seedLife })}
              />
            </div>
            <label className="gear-check">
              <input type="checkbox" checked={d.harvest} onChange={(e) => set({ ...d, harvest: e.target.checked })} />
              <span>
                {strings.species.harvest}
                <span className="muted small"> · {strings.species.harvestHint}</span>
              </span>
            </label>
            <fieldset className="fieldset">
              <legend>{strings.species.stages}</legend>
              <div className="stage-chips">
                {SPECIES_STAGES.map((stage) => {
                  const checked = d.stages.includes(stage);
                  return (
                    <label key={stage} className="stage-chip">
                      <input
                        type="checkbox"
                        className="visually-hidden"
                        checked={checked}
                        onChange={(e) =>
                          set({
                            ...d,
                            stages: e.target.checked ? [...d.stages, stage] : d.stages.filter((x) => x !== stage),
                          })
                        }
                      />
                      {checked && <Icon name="check" size={14} />}
                      <span>{strings.stages[stage]}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            {["default", ...SPECIES_STAGES.filter((s) => d.stages.includes(s))].map((k) => (
              <ProfileFields
                key={k}
                title={strings.species.profileFor(k)}
                draft={d.profiles[k]!}
                set={(p) => set({ ...d, profiles: { ...d.profiles, [k]: p } })}
              />
            ))}
            {firstIssue && d.common.trim() !== "" && (
              <p className="muted small" role="status">
                {firstIssue.path.join(" › ")}: {firstIssue.message}
              </p>
            )}
          </>
        );
      }}
    />
  );
}

function IconPicker({ value, onChange }: { value: PlantIconName; onChange: (v: PlantIconName) => void }) {
  return (
    <fieldset className="fieldset">
      <legend>{strings.species.icon}</legend>
      <div className="icon-picker">
        {PLANT_ICONS.map((i) => (
          <button
            key={i}
            type="button"
            aria-pressed={i === value}
            aria-label={strings.species.icons[i]}
            onClick={() => onChange(i)}
          >
            <PlantGlyph name={i} />
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function ProfileFields({ title, draft, set }: { title: string; draft: ProfileDraft; set: (d: ProfileDraft) => void }) {
  return (
    <details className="fieldset">
      <summary>{title}</summary>
      {RANGE_METRICS.map((m) => (
        <div key={m} className="row-2">
          <NumberField
            decimal
            label={`${strings.species.metrics[m]} ${strings.species.min}`}
            value={draft.ranges[m][0]}
            onChange={(v) => set({ ...draft, ranges: { ...draft.ranges, [m]: [v, draft.ranges[m][1]] } })}
          />
          <NumberField
            decimal
            label={`${strings.species.metrics[m]} ${strings.species.max}`}
            value={draft.ranges[m][1]}
            onChange={(v) => set({ ...draft, ranges: { ...draft.ranges, [m]: [draft.ranges[m][0], v] } })}
          />
        </div>
      ))}
      <NumberField
        label={strings.species.fertilizeEvery}
        value={draft.fertilize_every_days}
        onChange={(v) => set({ ...draft, fertilize_every_days: v })}
      />
      <SelectField label={strings.species.light} value={draft.light} onChange={(light) => set({ ...draft, light })}>
        <option value="">{strings.species.none}</option>
        {LIGHT_LEVELS.map((l) => (
          <option key={l} value={l}>
            {strings.species.lights[l]}
          </option>
        ))}
      </SelectField>
      <TextArea label={strings.species.notes} value={draft.notes} onChange={(notes) => set({ ...draft, notes })} />
    </details>
  );
}
