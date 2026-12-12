import type { Extra } from "@rhizel/shared";
import { useSettings } from "./api/careQueries";

export type ExtrasState = Record<Extra, boolean> & { ready: boolean };

/**
 * Which extras are on. While settings load (or an older server sends none) every extra counts as on, so a feature
 * never flashes away on a populated install; an empty install has nothing to show anyway.
 */
export function useExtras(): ExtrasState {
  const data = useSettings().data;
  const e = data?.extras;
  return {
    costs: e?.costs ?? true,
    supplies: e?.supplies ?? true,
    nodes: e?.nodes ?? true,
    assistants: e?.assistants ?? true,
    ready: e !== undefined,
  };
}
