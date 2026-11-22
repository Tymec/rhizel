import { useTasks } from "../api/careQueries";
import { useMe } from "../api/queries";
import { strings } from "../strings";
import type { IconName } from "./icons";

/** The five destinations, in the bottom tab bar (phone) and the side nav (wide). */
export const NAV_ITEMS: { to: string; label: string; icon: IconName; end: boolean }[] = [
  { to: "/", label: strings.nav.today, icon: "today", end: true },
  { to: "/plants", label: strings.nav.plants, icon: "plants", end: false },
  { to: "/places", label: strings.nav.places, icon: "places", end: false },
  { to: "/propagation", label: strings.nav.propagation, icon: "propagate", end: false },
  { to: "/settings", label: strings.nav.settings, icon: "settings", end: false },
];

/** How many tasks are due today or late, for the Today badge (UI design §6.1). */
export function useDueCount(): number {
  const me = useMe();
  const tasks = useTasks(2, me.isSuccess);
  return (tasks.data ?? []).filter((t) => t.state === "overdue").length;
}
