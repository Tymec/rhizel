export const common = {
  appName: "Rhizel",
  breadcrumb: "Breadcrumb",
  nav: {
    today: "Today",
    plants: "Plants",
    places: "Spaces",
    propagation: "Propagate",
    costs: "Costs",
    settings: "Settings",
  },
  navLabel: "Main",
  routeError: {
    title: "Something went wrong",
    sub: "This screen hit an unexpected error.",
  },
  navActions: {
    collapse: "Collapse sidebar",
    expand: "Expand sidebar",
  },
  dates: {
    today: "Today",
    yesterday: "Yesterday",
    weekAgo: "A week ago",
    prevMonth: "Previous month",
    nextMonth: "Next month",
    foot: "Tap a day to pick it. Later days can't be picked.",
    footFuture: "Tap a day to pick it. Earlier days can't be picked.",
    tomorrow: "Tomorrow",
    inWeek: "In a week",
    inTwoWeeks: "In two weeks",
    months: [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ],
    monthsShort: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    weekdaysShort: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    weekdaysMin: ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"],
  },
  actions: {
    add: "Add",
    save: "Save",
    saving: "Saving…",
    tryAgain: "Try again",
    undo: "Undo",
    close: "Close",
    cancel: "Cancel",
    done: "Done",
    back: "Back",
    logIn: "Log in",
    logOut: "Log out",
    edit: "Edit",
    clear: "Clear",
    remove: "Remove",
  },
  fields: {
    hour: "Hour",
    minute: "Minute",
    hourPart: (label: string) => `${label}, hour`,
    minutePart: (label: string) => `${label}, minute`,
    less: (label: string) => `Less ${label}`,
    more: (label: string) => `More ${label}`,
    day: "day",
    days: "days",
    clickToType: "Click to type",
  },
  errors: {
    network: "Couldn't reach the server. Your changes are still here. Try again.",
    unauthorized: "Wrong password, or you've been logged out.",
    internal: "Something went wrong on the server. Your changes are still here. Try again.",
    /** The same two failures while loading a page: nothing was changed, so nothing is said about changes. */
    loadNetwork: "Couldn't reach the server. Check the connection and try again.",
    loadInternal: "This didn't load: something went wrong on the server. Try again in a moment.",
    not_found: "This no longer exists.",
    rate_limited: "Too many wrong tries. Wait a moment and try again.",
    forbidden: "This isn't allowed from here.",
    offline: "Needs a connection",
  } as Record<string, string | undefined> & {
    network: string;
    unauthorized: string;
    internal: string;
    loadNetwork: string;
    loadInternal: string;
  },
  login: {
    title: "Log in",
    password: "Password",
    /** Shown while the server says to wait before the next try (a lockout after wrong passwords). */
    wait: (seconds: number) => {
      const minutes = Math.ceil(seconds / 60);
      return seconds < 60
        ? `Too many wrong tries. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`
        : `Too many wrong tries. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
    },
  },
  pages: {
    today: "Today",
    plants: "Plants",
    places: "Spaces",
    propagation: "Propagate",
    settings: "Settings",
    species: "Plant kinds",
    notFound: "Page not found",
  },
  placeholder: {
    comingSoon: "Coming soon.",
  },
  toast: {
    undoFailed: (why: string) => `Couldn't undo: ${why}`,
  },
  search: {
    pages: "Pages",
    label: "Search plants and spaces",
    nav: "Search",
    shortcut: "Ctrl K",
    plants: "Plants",
    places: "Spaces",
    room: "Room",
    area: "Area",
    hint: "Type a plant, kind, room or system.",
    alsoCalled: (alias: string) => `Also called ${alias}`,
    none: (q: string) => `Nothing matches “${q}”.`,
  },
  loading: "Loading…",
  backHome: "Back to Today",
} as const;
