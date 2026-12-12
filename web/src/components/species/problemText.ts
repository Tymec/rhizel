import { strings } from "../../strings";
import { num } from "../fields";
import { type Draft, RANGE_METRICS, type RangeMetric } from "./speciesDraft";

const P = strings.kinds.problems;
const S = strings.species;

/** The field's name as the form shows it. The short form's own boxes carry their short labels. */
function labelOf(profile: string, field: string, short: boolean): string {
  if (short && profile === "default") {
    if (field === "water_every_days") return strings.kinds.water;
    if (field === "humidity_pct") return strings.kinds.humidity;
    if (field === "fertilize_every_days") return strings.kinds.feed;
  }
  const name = field === "fertilize_every_days" ? S.fertilizeEvery : (S.metrics[field] ?? S.profiles);
  return `${S.profileFor(profile)}, ${name}`;
}

/**
 * What stops a kind from being saved, in plain words: the field by its label and what to change. `issue` is the
 * schema's first complaint; only its path is used, so a key or the schema's own wording never reaches the screen.
 */
export function problemText(issue: { path: readonly PropertyKey[] }, d: Draft, short = false): string {
  const [top, profile, field] = issue.path.map(String);
  if (top === "id") return d.common.trim() !== "" && /[a-z0-9]/i.test(d.common) ? P.nameTaken : P.nameLetters;
  if (top === "stages") return P.stages;
  if (top === "seed_life_years") return P.seedLife(S.seedLife);
  if (top !== "profiles" || !profile || !field) return P.other;
  const label = labelOf(profile, field, short);
  if (field === "fertilize_every_days") return P.wholeDays(label);
  if (!(RANGE_METRICS as readonly string[]).includes(field)) return P.other;
  const [lo, hi] = d.profiles[profile]?.ranges[field as RangeMetric] ?? ["", ""];
  if (lo.trim() === "" || hi.trim() === "") return P.both(label);
  if (Number.isNaN(num(lo)) || Number.isNaN(num(hi))) return P.numbers(label);
  return P.order(label);
}
