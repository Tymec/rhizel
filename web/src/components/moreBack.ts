import { strings } from "../strings";
import { useWide } from "../useWide";

/** Where Alerts, Safety, Activity, Gallery and Costs go back to: More on a phone, Today beside the sidebar. */
export function useMoreBack(): { backTo: string; backLabel: string } {
  return useWide()
    ? { backTo: "/", backLabel: strings.pages.today }
    : { backTo: "/more", backLabel: strings.more.title };
}
