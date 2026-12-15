export const heated = {
  heated: {
    badge: "Heated",
    /** "Heated · 27 °C": the heater's set point. */
    badgeAt: (c: number) => `Heated · ${c} °C`,
    /** The badge's accessible name: the heater, and its probe reading when there is one. */
    heater: (name: string, probeC: number | null) => (probeC === null ? name : `${name}, probe ${probeC} °C`),
  },
} as const;
