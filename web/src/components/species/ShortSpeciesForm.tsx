import { LIGHT_LEVELS, SPECIES_STAGES } from "@rhizel/shared";
import { type KeyboardEvent, type ReactNode, useRef } from "react";
import { Link, useNavigate } from "react-router";
import { type SpeciesView, useSaveSpecies, useSpeciesList } from "../../api/queries";
import { safeBack, withParam } from "../../safeBack";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { handSpecies } from "../../wishDetour";
import { Fold } from "../Fold";
import { SelectField, TextArea, TextField } from "../fields";
import { PlantGlyph } from "../icons";
import { Segmented } from "../kit";
import { SaveForm } from "../SaveForm";
import { Switch } from "../Switch";
import { type Grows, KIND_PICKS, KIND_PRESETS, type KindPick } from "./kindPresets";
import { problemText } from "./problemText";
import { IconPicker, ProfileFields } from "./SpeciesFields";
import { copyCare, type FillKey, forSave, initialShort, refill, type ShortDraft, touch } from "./shortDraft";
import { type RangeMetric, slugify, toSpecies } from "./speciesDraft";

const K = strings.kinds;

/** "Grows in" from a link's ?grows= (Add plant's "Where does it live?"): soil or water, else soil. */
export const growsFrom = (v: string | null | undefined): Grows => (v === "water" || v === "hydro" ? "hydro" : "soil");

/**
 * A new plant kind in a few taps: a name, what it is like (which fills in the care), two care lines and the
 * place it grows. Everything else is under More details. Editing a kind keeps the full form (Species page).
 */
export function ShortSpeciesForm({
  common = "",
  grows = "soil",
  back,
  detour = false,
  onDone,
  renderLayout,
  extraActions,
}: {
  common?: string;
  grows?: Grows;
  /** Where Add kind lands, as `back` with ?species= added (a same-app path). */
  back?: string | null;
  /** Opened from a wish's form: done goes back to it with the kind (wishDetour). */
  detour?: boolean;
  /** Used instead of leaving the page: the form sits in a dialog that handles the new kind itself. */
  onDone?: (kind: SpeciesView) => void;
  renderLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
  extraActions?: ReactNode;
}) {
  const save = useSaveSpecies();
  const list = useSpeciesList();
  const navigate = useNavigate();
  const wide = useWide();
  const safe = safeBack(back ?? null);
  const goTo = (id: string) => (safe && withParam(safe, "species", id)) || `/settings/species/${id}`;
  /** Done: back to the wish's form through history, else to `back` (or the kind's page). */
  const finish = (id: string) => {
    if (detour) {
      handSpecies(id);
      navigate(-1);
    } else navigate(goTo(id), { replace: true }); // replace on purpose, with or without ?back=: "use the existing one" leaves no dead New kind page behind
  };
  // A name that is taken (the detour's name may be added already): offer the one there is.
  const clash = (d: ShortDraft) => list.data?.find((s) => s.id === slugify(d.common));
  const byName = [...(list.data ?? [])].sort((a, b) => a.names.common.localeCompare(b.names.common));

  return (
    <SaveForm
      initial={initialShort(common, grows)}
      submitLabel={K.submit}
      renderLayout={renderLayout}
      extraActions={extraActions}
      canSubmit={(d) => toSpecies(forSave(d), slugify(d.common)).success && !clash(d)}
      onSave={(d) => save.mutateAsync(toSpecies(forSave(d), slugify(d.common)).data!)}
      onSaved={(v) => (onDone ? onDone(v as SpeciesView) : finish((v as SpeciesView).id))}
      render={(d, set) => {
        const taken = clash(d);
        const parsed = toSpecies(forSave(d), slugify(d.common));
        const firstIssue = parsed.success ? null : parsed.error.issues[0];
        /** Sets values and marks the fields as the grower's own. */
        const edit = (next: ShortDraft, ...keys: FillKey[]) => set(touch(next, ...keys));
        const def = d.profiles.default!;
        const setDefault = (patch: Partial<typeof def>) =>
          ({ ...d, profiles: { ...d.profiles, default: { ...def, ...patch } } }) as ShortDraft;
        const setRange = (m: "water_every_days" | "humidity_pct", r: [string, string]) =>
          setDefault({ ranges: { ...def.ranges, [m]: r } });
        const stagesShown = SPECIES_STAGES.filter(
          (s) => d.moreStages || d.stages.includes(s) || KIND_PRESETS[d.pick].stages.includes(s),
        );
        const hiddenInSoil: RangeMetric[] = d.kind === "soil" ? ["ph", "ec", "water_c"] : [];
        // "All stages" keeps only what the form above doesn't show: pH, EC and water temperature (none in soil).
        const hiddenInDefault: RangeMetric[] = [...hiddenInSoil, "water_every_days", "humidity_pct", "lux", "dli"];
        const water = (
          <div className="field">
            <span className="field-label">{K.water}</span>
            <RangeRow
              label={K.water}
              value={def.ranges.water_every_days}
              unit={K.days}
              onChange={(r) => edit(setRange("water_every_days", r), "water")}
            />
          </div>
        );
        const light = (
          <div className="field">
            <span className="field-label">{K.light}</span>
            <Segmented
              label={K.light}
              value={def.light}
              onChange={(l) => edit(setDefault({ light: l }), "light")}
              options={LIGHT_LEVELS.map((l) => ({ value: l, label: K.lights[l] }))}
            />
          </div>
        );
        const grows = (
          <div className="field">
            <span className="field-label">{K.grows}</span>
            <Segmented
              label={K.grows}
              value={d.kind as Grows}
              onChange={(kind) => set(refill({ ...d, kind }))}
              options={(["soil", "hydro", "both"] as const).map((g) => ({ value: g, label: K.growsIn[g] }))}
            />
          </div>
        );
        return (
          <>
            <TextField
              label={K.name}
              required
              autoFocus={common === ""}
              value={d.common}
              onChange={(name) => set({ ...d, common: name })}
            />
            {taken && (
              <p className="form-error" role="status">
                {K.exists}{" "}
                <Link
                  to={goTo(taken.id)}
                  replace={!!safe}
                  onClick={(e) => {
                    e.preventDefault();
                    if (onDone) onDone(taken);
                    else finish(taken.id);
                  }}
                >
                  {strings.species.pickExisting(taken.names.common)}
                </Link>
              </p>
            )}
            <KindCards value={d.pick} onChange={(pick) => set(refill({ ...d, pick }))} />
            {/* Wide screens pair the two short fields, so the dialog fits without scrolling. */}
            {wide ? (
              <>
                <div className="form-grid-2">
                  {water}
                  {grows}
                </div>
                {light}
              </>
            ) : (
              <>
                {water}
                {light}
                {grows}
              </>
            )}
            <Fold className="fold-form" label={K.more} meta={K.moreSub}>
              <div className="stack">
                <SelectField
                  label={K.copy}
                  hint={K.copyHint}
                  value={d.copied}
                  onChange={(id) => {
                    const from = list.data?.find((s) => s.id === id);
                    // None keeps the values as they are; it only stops naming a source.
                    if (from) set(copyCare(d, from));
                    else if (id === "") set({ ...d, copied: "" });
                  }}
                >
                  <option value="">{K.copyPick}</option>
                  {byName.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.names.common}
                    </option>
                  ))}
                </SelectField>
                <TextField
                  label={strings.species.latinName}
                  placeholder={K.latinHint}
                  value={d.latin}
                  onChange={(latin) => set({ ...d, latin })}
                />
                <IconPicker plain value={d.icon} onChange={(icon) => edit({ ...d, icon }, "icon")} />
                <div className="form-grid-2">
                  <TextField
                    label={K.feed}
                    inputMode="numeric"
                    unit={K.days}
                    value={def.fertilize_every_days}
                    onChange={(v) => edit(setDefault({ fertilize_every_days: v }), "feed")}
                  />
                  <div className="field">
                    <span className="field-label">{K.humidity}</span>
                    <RangeRow
                      label={K.humidity}
                      value={def.ranges.humidity_pct}
                      unit="%"
                      onChange={(r) => set(setRange("humidity_pct", r))}
                    />
                  </div>
                </div>
                <div className="field" role="group" aria-label={strings.species.stages}>
                  <span className="field-label">{strings.species.stages}</span>
                  <div className="stage-chips">
                    {stagesShown.map((stage) => {
                      const checked = d.stages.includes(stage);
                      return (
                        <label key={stage} className="stage-chip">
                          <input
                            type="checkbox"
                            className="visually-hidden"
                            checked={checked}
                            onChange={(e) =>
                              edit(
                                {
                                  ...d,
                                  stages: e.target.checked ? [...d.stages, stage] : d.stages.filter((x) => x !== stage),
                                },
                                "stages",
                              )
                            }
                          />
                          <span>{strings.stages[stage]}</span>
                        </label>
                      );
                    })}
                    {!d.moreStages && stagesShown.length < SPECIES_STAGES.length && (
                      <button type="button" className="stage-chip" onClick={() => set({ ...d, moreStages: true })}>
                        {K.moreStages}
                      </button>
                    )}
                  </div>
                </div>
                <div className="switch-row">
                  <span className="switch-row-text">
                    <b>{strings.species.harvest}</b>
                    <small className="muted">{K.harvestHint}</small>
                  </span>
                  <Switch
                    label={strings.species.harvest}
                    on={d.harvest}
                    onChange={(harvest) => edit({ ...d, harvest }, "harvest")}
                  />
                </div>
                <TextArea
                  label={strings.species.notes}
                  value={def.notes}
                  onChange={(notes) => set(setDefault({ notes }))}
                />
                <Fold className="kind-stages" label={K.perStage}>
                  {[
                    ...(d.kind === "soil" ? [] : ["default"]),
                    ...SPECIES_STAGES.filter((s) => d.stages.includes(s)),
                  ].map((k) => (
                    <ProfileFields
                      key={k}
                      title={strings.species.profileFor(k)}
                      draft={d.profiles[k]!}
                      hide={k === "default" ? hiddenInDefault : hiddenInSoil}
                      extras={k !== "default"}
                      set={(p) => {
                        const watered = p.ranges.water_every_days !== d.profiles[k]!.ranges.water_every_days;
                        const keys: FillKey[] = [];
                        if (k === "default") {
                          if (watered) keys.push("water");
                          if (p.light !== def.light) keys.push("light");
                          if (p.fertilize_every_days !== def.fertilize_every_days) keys.push("feed");
                          if (p.ranges.ph !== def.ranges.ph) keys.push("ph");
                          if (p.ranges.ec !== def.ranges.ec) keys.push("ec");
                        } else if (k === "dormant" && watered) keys.push("dormantWater");
                        edit({ ...d, profiles: { ...d.profiles, [k]: p } }, ...keys);
                      }}
                    />
                  ))}
                </Fold>
              </div>
            </Fold>
            {firstIssue && d.common.trim() !== "" && (
              <p className="muted small" role="status">
                {problemText(firstIssue, d, true)}
              </p>
            )}
          </>
        );
      }}
    />
  );
}

/** "[lo] to [hi] unit": two small boxes, each named for screen readers ("Water about every min"). */
function RangeRow({
  label,
  value,
  unit,
  onChange,
}: {
  label: string;
  value: [string, string];
  unit: string;
  onChange: (v: [string, string]) => void;
}) {
  return (
    <div className="kind-range">
      <input
        inputMode="decimal"
        aria-label={`${label} ${strings.species.min}`}
        value={value[0]}
        onChange={(e) => onChange([e.target.value, value[1]])}
      />
      <span className="muted">{K.to}</span>
      <input
        inputMode="decimal"
        aria-label={`${label} ${strings.species.max}`}
        value={value[1]}
        onChange={(e) => onChange([value[0], e.target.value])}
      />
      <span className="muted">{unit}</span>
    </div>
  );
}

/** "What is it like?": four cards, one answer. Arrow keys move the pick, like any radio group. */
function KindCards({ value, onChange }: { value: KindPick; onChange: (v: KindPick) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (e: KeyboardEvent, i: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const n = (i + step + KIND_PICKS.length) % KIND_PICKS.length;
    onChange(KIND_PICKS[n]!);
    refs.current[n]?.focus();
  };
  return (
    <div className="field">
      <span className="field-label">{K.like}</span>
      <div className="kind-cards" role="radiogroup" aria-label={K.like}>
        {KIND_PICKS.map((p, i) => (
          <button
            key={p}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={p === value}
            tabIndex={p === value ? 0 : -1}
            className="kind-card"
            onClick={() => onChange(p)}
            onKeyDown={(e) => move(e, i)}
          >
            <span className="kind-card-icon">
              <PlantGlyph name={KIND_PRESETS[p].icon} size={22} />
            </span>
            <b>{K.picks[p].title}</b>
            <small className="muted">{K.picks[p].sub}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
