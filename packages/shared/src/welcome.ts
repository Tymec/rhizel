/** Today's welcome guide for a new install (three steps; gone for good once done or hidden). */
export type WelcomeView = {
  show: boolean;
  /** The oldest plant that is still alive. */
  first_plant: {
    id: string;
    name: string;
    /** "<pot or vessel name> · <room>"; null while it isn't placed. */
    where: string | null;
    scope: { type: "system" | "vessel"; id: string } | null;
  } | null;
  /** Any care has been logged. */
  care_logged: boolean;
  /** A phone is subscribed to push or an enabled notification channel exists. */
  reminders_on: boolean;
};
