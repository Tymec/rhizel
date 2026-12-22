const names = new Intl.Collator(undefined, { numeric: true });

/** Names in the order a person counts them: "Tray 4" before "Tray 10". */
export const compareNames = (a: string, b: string): number => names.compare(a, b);
