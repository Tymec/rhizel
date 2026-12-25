import { type SafetyBadgeLevel, staysWhileAway } from "@rhizel/shared";
import { useAbout } from "../api/aboutQueries";
import { useTasks } from "../api/careQueries";
import { useMe } from "../api/queries";
import { useSafety } from "../api/safetyQueries";
import { useUnseenAlerts } from "../api/sensorQueries";
import { shown, useExtras } from "../extras";
import { newerRelease } from "../pages/settings/About";
import { strings } from "../strings";
import { useAwayNow } from "./care/away";
import type { IconName } from "./icons";

export type NavItem = { to: string; label: string; icon: IconName; end: boolean };

/** The four places, on both widths. Everything else is risen (it needs a look) or sits under More. */
const TODAY: NavItem = { to: "/", label: strings.nav.today, icon: "today", end: true };
export const PLACES: NavItem[] = [
  TODAY,
  { to: "/plants", label: strings.nav.plants, icon: "plants", end: false },
  { to: "/places", label: strings.nav.places, icon: "places", end: false },
  { to: "/propagation", label: strings.nav.propagation, icon: "propagate", end: false },
];

const ALERTS: NavItem = { to: "/alerts", label: strings.alerts.nav, icon: "bell", end: false };
const SAFETY: NavItem = { to: "/safety", label: strings.safety.nav, icon: "shield", end: false };
const ACTIVITY: NavItem = { to: "/activity", label: strings.activity.title, icon: "history", end: false };
const GALLERY: NavItem = { to: "/gallery", label: strings.gallery.title, icon: "photo", end: false };
const GUIDES: NavItem = { to: "/guides", label: strings.guides.title, icon: "book", end: false };
const COSTS: NavItem = { to: "/costs", label: strings.nav.costs, icon: "costs", end: false };

export type SafetyNavInput = { in_use: boolean; water_nodes: boolean; badge: SafetyBadgeLevel; emergency: boolean };
export type NavModelInput = {
  alerts: number;
  /**
   * "unknown" while Safety hasn't answered yet, or can't be read (a failed load with nothing cached): Safety is then
   * pinned, because not knowing isn't "no water to guard" (spec 06). Undefined is plain "not in use".
   */
  safety: SafetyNavInput | "unknown" | undefined;
  costs: boolean;
  newerRelease: boolean;
};
export type NavModel = {
  places: NavItem[];
  /** Above the More group, because they need a look (or guard water). */
  risen: NavItem[];
  more: NavItem[];
  safetyPinned: boolean;
  /** The one mark on the More button (phone) or Settings (wide), by priority. */
  moreMark: "alerts" | "safety" | "version" | null;
};

/**
 * What the navigation shows. Safety stays pinned while a node moves water, or while it is in use and not "All good",
 * or in an emergency (spec 06 beats decluttering). Alerts rise while some are unseen. Both sit under More otherwise,
 * and only once a node or a water system exists.
 */
export function navModel({ alerts, safety: read, costs, newerRelease }: NavModelInput): NavModel {
  const safety: SafetyNavInput | undefined =
    read === "unknown" ? { in_use: true, water_nodes: true, badge: "ok", emergency: false } : read;
  const inUse = safety?.in_use ?? false;
  const pinned = !!safety && (safety.water_nodes || safety.emergency || (safety.in_use && safety.badge !== "ok"));
  const alertsRisen = alerts > 0;
  const risen = [...(alertsRisen ? [ALERTS] : []), ...(pinned ? [SAFETY] : [])];
  const more = [
    ACTIVITY,
    GALLERY,
    GUIDES,
    ...(costs ? [COSTS] : []),
    ...(inUse && !alertsRisen ? [ALERTS] : []),
    ...(inUse && !pinned ? [SAFETY] : []),
  ];
  const safetyDot = inUse && !pinned && safety?.badge !== "ok";
  const moreMark = alertsRisen ? "alerts" : safetyDot ? "safety" : newerRelease ? "version" : null;
  return { places: PLACES, risen, more, safetyPinned: pinned, moreMark };
}

/** How many tasks are due today or late, for the Today badge (UI design §6.1). Paused ones don't count. */
export function useDueCount(): number {
  const me = useMe();
  const tasks = useTasks(2, me.isSuccess);
  const away = useAwayNow(me.isSuccess);
  return (tasks.data ?? []).filter((t) => t.state === "overdue" && (!away || staysWhileAway(t))).length;
}

/** Open alerts nobody has said "Got it" to, for the Alerts badge (M5a). */
export function useAlertCount(): number {
  const me = useMe();
  return useUnseenAlerts(me.isSuccess).data?.length ?? 0;
}

/** Safety badge level for desktop SideNav and phone header shield button (M5c). */
export function useSafetyBadge(): SafetyBadgeLevel {
  const me = useMe();
  return useSafety(me.isSuccess).data?.summary.badge ?? "ok";
}

/** The navigation for this install, from live data. */
export function useNavModel(): NavModel {
  const me = useMe();
  const alerts = useAlertCount();
  const safety = useSafety(me.isSuccess);
  const summary = safety.data?.summary;
  const extras = useExtras();
  const about = useAbout().data;
  return navModel({
    alerts,
    safety: summary
      ? {
          in_use: summary.in_use,
          water_nodes: summary.water_nodes,
          badge: summary.badge,
          emergency: summary.emergency,
        }
      : // Not read yet (loading, or failed): conservative, so Safety shows until it answers (spec 06).
        "unknown",
    costs: shown(extras, "costs"),
    newerRelease: !!about && newerRelease(about) !== null,
  });
}
