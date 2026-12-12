import type { EquipmentInput, EquipmentKind, EquipmentPatch, EquipmentView } from "@rhizel/shared";
import { scheduleHours } from "../../energy";
import { strings } from "../../strings";
import { num, str } from "../fields";
import { hasLevelSection, stateParts } from "./gearState";

const L = strings.gear.equipment.level;

/** The equipment sheet's Level and schedule values, as typed. "" is not set. */
export type LevelValues = {
  level: string;
  /** Fans only; a light's is always 100 and the server sets it. */
  levelMax: string;
  onAt: string;
  offAt: string;
  setpoint: string;
  /** Measured watts as typed; "" is none. */
  measured: string;
  measuredOpen: boolean;
  /** The first-level question: is the typed watts what it uses at this level? */
  answer: "" | "yes" | "no";
};

export const levelFrom = (e?: EquipmentView): LevelValues => ({
  level: str(e?.level),
  levelMax: e?.kind === "fan" ? str(e.level_max) : "",
  onAt: e?.on_at ?? "",
  offAt: e?.off_at ?? "",
  setpoint: str(e?.setpoint_c),
  measured: str(e?.measured_watts),
  measuredOpen: false,
  answer: "",
});

/** What a new kind keeps (mirrors the server): lights and fans keep a level, lights keep times, heaters a set point. */
export function levelForKind(kind: EquipmentKind, v: LevelValues): LevelValues {
  const next = { ...v, answer: "" as const };
  if (kind === "light") {
    if (v.levelMax !== "" && v.levelMax !== "100") next.level = "";
    next.levelMax = "";
    next.setpoint = "";
  } else if (kind === "fan") {
    if (v.levelMax === "" && v.level !== "") next.levelMax = "100";
    next.onAt = "";
    next.offAt = "";
    next.setpoint = "";
  } else if (kind === "heater") {
    next.level = "";
    next.levelMax = "";
    next.onAt = "";
    next.offAt = "";
  } else {
    next.level = "";
    next.levelMax = "";
    next.onAt = "";
    next.offAt = "";
    next.setpoint = "";
  }
  return next;
}

const int = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : Number.NaN);
export const fanMaxOk = (s: string) => {
  const n = int(s);
  return (n >= 2 && n <= 10) || n === 100;
};

export type Problems = { level?: string; levelMax?: string; setpoint?: string; times?: string; measured?: string };

/** What is wrong with the typed values for this kind, in words; empty when fine. */
export function levelProblems(kind: EquipmentKind, v: LevelValues): Problems {
  const p: Problems = {};
  if (kind === "light") {
    if (v.level !== "" && !(int(v.level) >= 1 && int(v.level) <= 100)) p.level = L.levelBad;
    if (v.onAt !== "" && v.onAt === v.offAt) p.times = L.timesEqual;
  } else if (kind === "fan") {
    if (v.level !== "" || v.levelMax !== "") {
      if (v.levelMax === "" || v.level === "") p.level = L.speedNeeds;
      else if (!fanMaxOk(v.levelMax)) p.levelMax = L.speedOfBad;
      else if (!(int(v.level) >= 1 && int(v.level) <= int(v.levelMax))) p.level = L.speedBad;
    }
  } else if (kind === "heater") {
    const c = num(v.setpoint);
    if (v.setpoint !== "" && !(c !== undefined && Number.isFinite(c) && c >= 5 && c <= 45)) p.setpoint = L.setpointBad;
  }
  const m = num(v.measured);
  if (v.measured !== "" && !(m !== undefined && Number.isFinite(m) && m > 0))
    p.measured = strings.gear.equipment.measured.bad;
  return p;
}

/** The level as a fraction of full power, null when none or unusable. */
export function levelFraction(kind: EquipmentKind, v: LevelValues): number | null {
  if (kind !== "light" && kind !== "fan") return null;
  const level = int(v.level);
  const max = kind === "light" ? 100 : int(v.levelMax);
  return level >= 1 && max >= 1 && level <= max ? level / max : null;
}

/** The sheet asks once when a piece of gear that has watts gets its first level. */
export function needsQuestion(
  kind: EquipmentKind,
  v: LevelValues,
  initial: LevelValues,
  equipment: EquipmentView | undefined,
  watts: number | undefined,
  powered: boolean,
): boolean {
  return Boolean(
    equipment &&
      powered &&
      equipment.watts !== null &&
      watts !== undefined &&
      initial.level === "" &&
      v.level !== "" &&
      levelFraction(kind, v) !== null,
  );
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The watts to send with the first level: as typed, or scaled up to full power when the grower said they were measured at the level. */
export function answeredWatts(kind: EquipmentKind, v: LevelValues, watts: number): number {
  const frac = levelFraction(kind, v);
  return v.answer === "yes" && frac ? round2(watts / frac) : watts;
}

/** Hours a day the times make, or null when they aren't both set. */
export const hoursOf = (v: LevelValues): number | null => (v.onAt && v.offAt ? scheduleHours(v.onAt, v.offAt) : null);

/** The closed section's note: "20 % · 06:00–22:00", or "Not set". */
export function levelSummary(kind: EquipmentKind, v: LevelValues): string {
  const fan = kind === "fan" && v.level !== "" && v.levelMax !== "";
  const parts = stateParts({
    kind,
    level: v.level !== "" && (kind === "light" || fan) ? int(v.level) : null,
    level_max: kind === "light" ? 100 : fan ? int(v.levelMax) : null,
    on_at: v.onAt || null,
    off_at: v.offAt || null,
    setpoint_c: v.setpoint !== "" ? (num(v.setpoint) ?? null) : null,
  });
  return parts.length ? parts.join(" · ") : L.notSet;
}

export { hasLevelSection };

/** What to send for the section. A new one sends what is set; an edit only what changed. */
export function levelBody(
  kind: EquipmentKind,
  v: LevelValues,
  initial: LevelValues | null,
): Pick<EquipmentInput & EquipmentPatch, "level" | "level_max" | "on_at" | "off_at" | "setpoint_c" | "measured_watts"> {
  const out: ReturnType<typeof levelBody> = {};
  const was = initial ?? levelFrom();
  if (kind === "light" || kind === "fan") {
    if (v.level !== was.level || v.levelMax !== was.levelMax) {
      if (v.level === "") {
        if (initial) out.level = null;
      } else {
        out.level = int(v.level);
        if (kind === "fan") out.level_max = int(v.levelMax);
      }
    }
  }
  if (kind === "light" && (v.onAt !== was.onAt || v.offAt !== was.offAt)) {
    if (v.onAt === "" || v.offAt === "") {
      if (initial) {
        out.on_at = null;
        out.off_at = null;
      }
    } else {
      out.on_at = v.onAt;
      out.off_at = v.offAt;
    }
  }
  if (kind === "heater" && v.setpoint !== was.setpoint) {
    if (v.setpoint === "") {
      if (initial) out.setpoint_c = null;
    } else out.setpoint_c = num(v.setpoint);
  }
  if (v.measured !== was.measured) {
    if (v.measured === "") {
      if (initial) out.measured_watts = null;
    } else out.measured_watts = num(v.measured);
  }
  return out;
}
