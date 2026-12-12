import type { Extra } from "@rhizel/shared";
import { useSettings } from "./api/careQueries";

export type ExtrasState = Record<Extra, boolean> & {
  /** The settings have answered, or can't (a failed load). Until then the switches below are only a guess. */
  ready: boolean;
};

/**
 * Which extras are on. While settings load (or fail, or an older server sends none) every extra counts as on, so
 * what is already on a page never flashes away on an install that uses it. Navigation rows, tabs and switches also
 * wait for `ready` (`shown`), so a new install's first paint never shows an extra that turns out to be off.
 */
export function useExtras(): ExtrasState {
  const settings = useSettings();
  const e = settings.data?.extras;
  return {
    costs: e?.costs ?? true,
    supplies: e?.supplies ?? true,
    nodes: e?.nodes ?? true,
    assistants: e?.assistants ?? true,
    ready: !settings.isPending,
  };
}

/** For a navigation row, a tab or a switch: on only once the settings said so. */
export const shown = (extras: ExtrasState, extra: Extra): boolean => extras.ready && extras[extra];
