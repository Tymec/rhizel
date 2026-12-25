import { type Range, SPECIES_KINDS, SPECIES_STAGES, type Species } from "@rhizel/shared";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { useDeleteMarketPrice, useMarketPrices, useSetMarketPrice } from "../api/costQueries";
import { useSpeciesHeat } from "../api/heatQueries";
import { type SpeciesView, useSaveSpecies, useSpecies, useSpeciesList } from "../api/queries";
import { useToday } from "../components/care/careWords";
import { longDay, shortDay } from "../components/costs/rangeWords";
import { NumberField, SelectField, TextField } from "../components/fields";
import { GuidesRow } from "../components/guides/GuidesRow";
import { HeatCompareCard, hasHeatComparison } from "../components/heat/HeatCompareCard";
import { Icon } from "../components/icons";
import { Badge, Card, PageTitle, Row, Segmented, TopBar } from "../components/kit";
import { OtherNames } from "../components/OtherNames";
import { PlantIcon } from "../components/PlantIcon";
import { loadErrorText, SaveForm } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { problemText } from "../components/species/problemText";
import { growsFrom, ShortSpeciesForm } from "../components/species/ShortSpeciesForm";
import { IconPicker, ProfileFields } from "../components/species/SpeciesFields";
import { RANGE_METRICS, toDraft, toSpecies } from "../components/species/speciesDraft";
import { useToast } from "../components/Toast";
import { aliasesChanged } from "../lib/aliases";
import { currencySign, formatUnitPrice, parseUnitPrice, unitPriceInput, useCurrency } from "../money";
import { safeBack } from "../safeBack";
import { strings } from "../strings";
import { isDetour } from "../wishDetour";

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
              {p.dry_pct !== undefined && (
                <div>
                  <dt>{strings.species.dryAt}</dt>
                  <dd>{p.dry_pct} %</dd>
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
      <TopBar backTo="/settings/species" backLabel={strings.settings.sections.species} title={s.names.common} />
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
      <SpeciesHeatCard speciesId={s.id} name={s.names.common} />
      <MarketPriceCard speciesId={s.id} name={s.names.common} />
      <GuidesRow type="species" id={s.id} name={s.names.common} />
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

/** The plant kind's batches with and without heat; nothing while there is nothing to say. */
function SpeciesHeatCard({ speciesId, name }: { speciesId: string; name: string }) {
  const heat = useSpeciesHeat(speciesId);
  if (heat.error && !heat.data)
    return (
      <p className="form-error" role="alert">
        {loadErrorText(heat.error)}
      </p>
    );
  return heat.data && hasHeatComparison(heat.data) ? <HeatCompareCard compare={heat.data} kind={name} /> : null;
}

const K = strings.costs.market;
const A = strings.heat.after;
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
            {back.startsWith("/plants/new") ? strings.plants.add : strings.actions.back}
          </Link>
        </div>
      ) : (
        <TopBar backTo="/settings/species" backLabel={strings.settings.sections.species} title={strings.kinds.title} />
      )}
      <PageTitle title={strings.kinds.title} />
      <div className="form-surface">
        <ShortSpeciesForm
          common={params.get("common") ?? ""}
          grows={growsFrom(params.get("grows"))}
          back={back}
          detour={detour}
        />
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------- form

/** Editing a kind: every field, as before. A new kind has the short form (ShortSpeciesForm). */
function SpeciesForm({
  existing,
  onDone,
  renderLayout,
}: {
  existing: SpeciesView;
  onDone: () => void;
  renderLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const save = useSaveSpecies(existing.id);

  return (
    <SaveForm
      initial={toDraft(existing)}
      renderLayout={renderLayout}
      canSubmit={(d) => toSpecies(d, existing.id).success}
      // The other names ride beside the data, and only when the grower changed them.
      onSave={(d) =>
        save.mutateAsync({
          ...toSpecies(d, existing.id).data!,
          ...(aliasesChanged(existing.aliases, d.aliases) ? { aliases: d.aliases } : {}),
        })
      }
      onSaved={onDone}
      render={(d, set) => {
        const parsed = toSpecies(d, existing.id);
        const firstIssue = parsed.success ? null : parsed.error.issues[0];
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
            <div className="field">
              <span>{A.label}</span>
              <Segmented
                label={A.label}
                describedBy="after-sprouting-help"
                value={d.afterSprouting}
                options={[
                  { value: "off_heat", label: A.off },
                  { value: "keep_warm", label: A.keep },
                ]}
                onChange={(afterSprouting) => set({ ...d, afterSprouting })}
              />
              <small id="after-sprouting-help" className="muted">
                {d.afterSprouting === "" ? `${A.help} ${A.unset}` : A.help}
              </small>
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
            <OtherNames value={d.aliases} onChange={(aliases) => set({ ...d, aliases })} ownName={d.common} />
            {firstIssue && d.common.trim() !== "" && (
              <p className="muted small" role="status">
                {problemText(firstIssue, d)}
              </p>
            )}
          </>
        );
      }}
    />
  );
}
