/** Every user-visible string lives here, so a second UI language can be added later. */
export const strings = {
  appName: "hydro-core",
  nav: {
    today: "Today",
    plants: "Plants",
    places: "Places",
    propagation: "Propagation",
    settings: "Settings",
  },
  actions: {
    save: "Save",
    saving: "Saving…",
    tryAgain: "Try again",
    cancel: "Cancel",
    logIn: "Log in",
    logOut: "Log out",
  },
  errors: {
    network: "Couldn't reach the server. Your changes are still here — try again.",
    unauthorized: "Wrong password, or you've been logged out.",
    internal: "Something went wrong on the server. Your changes are still here — try again.",
    conflict: "That already exists.",
    not_found: "This no longer exists.",
  } as Record<string, string | undefined> & { network: string; unauthorized: string; internal: string },
  login: {
    title: "Log in",
    password: "Password",
  },
  pages: {
    today: "Today",
    plants: "Plants",
    places: "Places",
    propagation: "Propagation",
    settings: "Settings",
    species: "Species",
    notFound: "Page not found",
  },
  placeholder: {
    comingSoon: "Coming soon.",
  },
  settings: {
    species: "Species",
    speciesHint: "Built-in care profiles and your own species",
  },
  loading: "Loading…",
  backHome: "Back to Today",
} as const;
