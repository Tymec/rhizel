import type { CareKind } from "@rhizel/shared";
import { type ReactNode, useRef, useState } from "react";
import { type Scope, useCareStatus, useLogCare, useLogReading, useUndoCare } from "../../api/careQueries";
import { usePlants } from "../../api/queries";
import { isQueued } from "../../offline/queue";
import { strings } from "../../strings";
import { useOpenUsage } from "../gear/UsageHost";
import { useOffersUsage } from "../gear/UsageSection";
import { errorText } from "../SaveForm";
import { Tile } from "../Tile";
import { useToast } from "../Toast";
import { CareSheet, type CareValues } from "./CareSheet";
import { CARE_ICON, careSub, isOneTap, kindLabel, tileStatus, useToday } from "./careWords";

type Target = { scope: Scope; place: string; kind: CareKind; text?: string | null };

/**
 * Logging any care kind on a scope: one-tap kinds save at once, the rest open their sheet; every save offers Undo
 * (UI design §5). Returns `log` and the sheet element to render.
 */
export function useCareLogger(): { log: (t: Target) => void; sheet: ReactNode } {
  const logCare = useLogCare();
  const logReading = useLogReading();
  const undo = useUndoCare();
  const toast = useToast();
  const [open, setOpen] = useState<Target | null>(null);
  const openUsage = useOpenUsage();
  const offersUsage = useOffersUsage();
  // A second tap can land before React re-renders with isPending; the ref closes that gap.
  const busy = useRef(false);

  const save = async (t: Target, v: CareValues) => {
    const label = strings.care.toast(kindLabel(t.kind, t.text), t.place);
    const base = { scope_type: t.scope.type, scope_id: t.scope.id };
    if (t.kind === "reading") {
      const r = await logReading.mutateAsync({ ...base, ...v.reading });
      toast.show(label, () => undo(isQueued(r) ? r : { reading_entry_id: r.entry_id }));
    } else {
      const m = await logCare.mutateAsync({
        ...base,
        kind: t.kind,
        ...(v.data && { data: v.data }),
        ...(t.kind === "custom" && t.text ? { note: t.text } : {}),
        ...(v.uses?.length ? { uses: v.uses } : {}),
      });
      if (isQueued(m)) return toast.show(label, () => undo(m));
      toast.show(
        label,
        () => undo({ maintenance_id: m.id }),
        // "What you used" for a one-tap log that has saved (not one still waiting to sync).
        offersUsage(t.kind)
          ? {
              label: strings.gear.used.title,
              run: () =>
                openUsage({
                  log: { type: "maintenance", id: m.id, kind: t.kind },
                  scope: t.scope,
                  place: t.place,
                  when: strings.gear.used.justNow,
                }),
            }
          : undefined,
      );
    }
  };

  const log = (t: Target) => {
    if (!isOneTap(t.kind)) return setOpen(t);
    if (busy.current) return;
    busy.current = true;
    save(t, {})
      .catch((err: unknown) => toast.show(errorText(err)))
      .finally(() => {
        busy.current = false;
      });
  };

  const sheet = (
    <>
      {open && (
        <CareSheet
          open
          scope={open.scope}
          kind={open.kind}
          place={open.place}
          text={open.text}
          onClose={() => setOpen(null)}
          onSubmit={(v) => save(open, v)}
        />
      )}
    </>
  );
  return { log, sheet };
}

/** Care tiles of a scope (and, for a plant, of its system or vessel), each with its last-done or due line and mark (UI design §6.3, §7). */
export function CareTiles({
  scope,
  only,
  extra,
}: {
  scope: Scope;
  only?: (kind: CareKind, scope: Scope) => boolean;
  extra?: ReactNode;
}) {
  const status = useCareStatus(scope);
  const today = useToday();
  const { log, sheet } = useCareLogger();
  const home = status.data?.find((g) => g.scope.type === "system" && scope.type === "plant");
  const sharing = usePlants(home ? { system_id: home.scope.id } : {}, Boolean(home));
  const groups = (status.data ?? [])
    .map((g) => ({ ...g, kinds: g.kinds.filter((k) => (only ? only(k.kind, g.scope) : true)) }))
    .filter((g) => g.kinds.length > 0);

  return (
    <>
      {groups.map((g) => (
        <section key={`${g.scope.type}:${g.scope.id}`} className="care-group" aria-label={g.scope.name}>
          {scope.type === "plant" && g.scope.type === "system" && (
            <div className="care-group-h muted small">
              {strings.care.reservoirShared((sharing.data ?? []).filter((p) => p.status === "alive").length || 1)} ·{" "}
              {g.scope.name}
            </div>
          )}
          <div className="tiles care-tiles">
            {g.kinds.map((k) => (
              <Tile
                key={k.rule_id ?? k.kind}
                icon={CARE_ICON[k.kind]}
                label={kindLabel(k.kind, k.text)}
                sub={careSub(k, today)}
                status={tileStatus(k)}
                onClick={() => log({ scope: g.scope, place: g.scope.name, kind: k.kind, text: k.text })}
              />
            ))}
          </div>
        </section>
      ))}
      {extra}
      {sheet}
    </>
  );
}
