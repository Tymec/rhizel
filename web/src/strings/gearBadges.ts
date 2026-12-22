export const gearBadges = {
  gearBadges: {
    /** One kind in the row's accessible name: "Heater 27 °C", "Light off". */
    item: (kind: string, setpointC: number | null, off: boolean) =>
      [kind, setpointC === null ? null : `${setpointC} °C`, off ? "off" : null].filter(Boolean).join(" "),
    /** The row as a button to the page's "What affects it". */
    opens: (row: string) => `${row}: see what affects it`,
    setpoint: (c: number) => `${c} °C`,
    /** An icon's tooltip: the devices behind it, a heater's probe reading, and whether they are off. */
    title: (names: string[], probeC: number | null, off: boolean) =>
      [names.join(", "), probeC === null ? null : `probe ${probeC} °C`, off ? "off" : null].filter(Boolean).join(", "),
    more: (n: number) => `+${n}`,
  },
} as const;
