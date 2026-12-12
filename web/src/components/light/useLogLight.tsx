import type { EnvMetric } from "@rhizel/shared";
import { type ReactNode, useState } from "react";
import { type LightThing, LogLightSheet } from "./LogLightSheet";
import { ReadingsSheet } from "./ReadingsSheet";

type Opener = {
  thing: LightThing;
  area?: { id: string; name: string } | null;
  metric?: EnvMetric;
  choices?: LightThing[];
  /** Where the list's Log button logs, when that is not the thing listed (a plant reading comes from its tray). */
  logThing?: LightThing;
};

/**
 * Logging a light (or probe) reading from anywhere: `log` opens the sheet on a preset thing, `list` opens the last
 * readings (which has its own Log button). Render `sheet` once.
 */
export function useLogLight(): { log: (o: Opener) => void; list: (o: Opener) => void; sheet: ReactNode } {
  const [open, setOpen] = useState<{ kind: "log" | "list"; o: Opener } | null>(null);
  // The opener stays until the sheet has closed, so its title doesn't flip while it slides away.
  const [last, setLast] = useState<Opener | null>(null);
  const show = (kind: "log" | "list") => (o: Opener) => {
    setLast(o);
    setOpen({ kind, o });
  };
  const o = last;
  return {
    log: show("log"),
    list: show("list"),
    sheet: o && (
      <>
        <LogLightSheet
          open={open?.kind === "log"}
          onClose={() => setOpen(null)}
          thing={o.thing}
          area={o.area}
          metric={o.metric}
          choices={o.choices}
        />
        <ReadingsSheet
          open={open?.kind === "list"}
          onClose={() => setOpen(null)}
          thing={o.thing}
          metric={o.metric}
          onLog={() => setOpen({ kind: "log", o: { ...o, thing: o.logThing ?? o.thing } })}
        />
      </>
    ),
  };
}
