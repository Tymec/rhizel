import {
  effectiveProfile,
  LIGHT_FALLBACK,
  type LightView,
  type Profile,
  type Range,
  type Species,
  type SpeciesStage,
} from "@rhizel/shared";

/** A plant's lux range for its stage: the profile's own, a plant override, else the band of its `light` level. */
export function rangeFor(
  data: Pick<Species, "profiles">,
  stage: SpeciesStage,
  overrides: Record<string, Profile> = {},
): { range: Range | null; range_from: LightView["range_from"]; dli_range: Range | null } {
  const profile = effectiveProfile(data, stage, overrides);
  const overridden = overrides.default?.lux ?? overrides[stage]?.lux;
  const range: Range | null = profile.lux ?? (profile.light ? LIGHT_FALLBACK[profile.light] : null);
  const range_from: LightView["range_from"] = profile.lux
    ? overridden
      ? "override"
      : "stage"
    : profile.light
      ? "light"
      : null;
  return { range, range_from, dli_range: profile.dli ?? null };
}
