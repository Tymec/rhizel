import { type CareKind, type CareScope, ROLES_FOR, type TimelineEvent, type TimelineUse } from "@rhizel/shared";
import { useState } from "react";
import type { Scope } from "../../api/careQueries";
import { useSetLogUses } from "../../api/gearQueries";
import { useSingleFlight } from "../../api/singleFlight";
import { strings } from "../../strings";
import { kindLabel } from "../care/careWords";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { rolesForKind, UsageSection, type UseRow, useUsePrefill } from "./UsageSection";

const U = strings.gear.used;
export type UsageLog = { type: "maintenance" | "treatment"; id: string; kind?: CareKind };

/** The care log behind a timeline entry, the scope it was logged on (else `fallback`) and what it used. */
export function usageOf(e: TimelineEvent, fallback: Scope): { log: UsageLog; scope: Scope; current: UseRow[] } {
  const d = e.data as {
    maintenance_id: string;
    kind: CareKind;
    scope_type?: CareScope;
    scope_id?: string;
    uses?: TimelineUse[];
  };
  return {
    log: { type: "maintenance", id: d.maintenance_id, kind: d.kind },
    scope: d.scope_type && d.scope_id ? { type: d.scope_type, id: d.scope_id } : fallback,
    current: (d.uses ?? []).map((u) => ({ product_id: u.product_id, amount: u.amount })),
  };
}

/** "What you used" for a log that's already saved (a one-tap toast or a history entry). Saving replaces its uses. */
export function UsageSheet({
  log,
  scope,
  place,
  when,
  current = [],
  onClose,
}: {
  log: UsageLog;
  scope: Scope;
  /** What the log has used so far; empty means the prefill applies. */
  current?: UseRow[];
  place: string;
  /** "just now", "2 d ago". */
  when?: string;
  onClose: () => void;
}) {
  const sub = [log.kind ? kindLabel(log.kind) : null, place, when].filter(Boolean).join(" · ");
  return (
    <Sheet open title={U.title} sub={sub} onClose={onClose}>
      <UsageForm log={log} scope={scope} current={current} onClose={onClose} />
    </Sheet>
  );
}

function UsageForm({
  log,
  scope,
  current,
  onClose,
}: {
  log: UsageLog;
  scope: Scope;
  current: UseRow[];
  onClose: () => void;
}) {
  const roles = log.type === "treatment" ? ROLES_FOR.treat : log.kind ? rolesForKind(log.kind) : [];
  const fresh = current.length === 0;
  // Jars, pots and vessels have no reservoir volume to dose by: the grower says how much water.
  const askLitres = fresh && (log.kind === "fertilize" || log.kind === "change_water") && scope.type !== "system";
  const [litres, setLitres] = useState<number | undefined>(undefined);
  const { prefill, recent, doseLitres, refreshing } = useUsePrefill({ scope, kind: log.kind, roles, litres });
  const [own, setOwn] = useState<UseRow[] | null>(null);
  const save = useSingleFlight(useSetLogUses());
  const toast = useToast();
  const rows = own ?? (fresh ? (prefill?.rows ?? []) : current);

  return (
    <>
      <UsageSection
        roles={roles}
        value={rows}
        onChange={setOwn}
        prefill={fresh ? prefill : undefined}
        recent={recent}
        folded={false}
        litres={askLitres ? { value: litres ?? doseLitres ?? 1, onChange: setLitres } : undefined}
      />
      {save.error && (
        <p className="form-error" role="alert">
          {errorText(save.error)}
        </p>
      )}
      <button
        type="button"
        className="button-main"
        // New litres refetch the dose: don't save the old amounts meanwhile.
        disabled={save.isPending || (fresh && own === null && refreshing)}
        onClick={() =>
          save.mutate(
            { ...(log.type === "maintenance" ? { maintenance_id: log.id } : { treatment_id: log.id }), uses: rows },
            {
              onSuccess: () => {
                onClose();
                toast.show(U.saved);
              },
            },
          )
        }
      >
        {U.save}
      </button>
      <button type="button" className="link-button use-skip" onClick={onClose}>
        {U.nothing}
      </button>
    </>
  );
}
