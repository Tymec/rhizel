import type { CareKind, EquipmentDetail } from "@rhizel/shared";
import { useState } from "react";
import { useCareStatus, useCreateRule, useRules } from "../../api/careQueries";
import { CARE_ICON, kindLabel, useToday } from "../../components/care/careWords";
import { RuleForm } from "../../components/care/RemindersList";
import { UpkeepLogSheet, useLogUpkeep } from "../../components/care/UpkeepLogSheet";
import { intervalLine, lastLine, type UpkeepRow, upkeepRows } from "../../components/care/upkeep";
import { Icon } from "../../components/icons";
import { Card, Row } from "../../components/kit";
import { errorText } from "../../components/SaveForm";
import { Sheet } from "../../components/Sheet";
import { strings } from "../../strings";

const P = strings.gear.page;
const U = strings.gear.upkeep;

type Target = { id: string; name: string };
const scopeOf = (e: Target) => ({ type: "equipment" as const, id: e.id });

/** The reminder sheet for a piece of equipment: a new one (optionally with a kind chosen) or an existing rule. */
export function RuleSheet({
  e,
  editing,
  initialKind,
  onClose,
}: {
  e: Target;
  editing: UpkeepRow["rule"] | "new" | null;
  initialKind?: CareKind;
  onClose: () => void;
}) {
  const rules = useRules(scopeOf(e));
  return (
    <Sheet
      open={editing !== null}
      title={
        editing && editing !== "new"
          ? strings.reminders.editTitle(kindLabel(editing.kind, editing.text))
          : strings.reminders.add
      }
      sub={e.name}
      onClose={onClose}
    >
      {editing && (
        <RuleForm
          scope={scopeOf(e)}
          rule={editing === "new" ? null : editing}
          taken={rules.data ?? []}
          initialKind={initialKind}
          onDone={onClose}
        />
      )}
    </Sheet>
  );
}

/** What this piece of equipment needs doing and when it was last done (calibrate, clean, check, your own). */
export function UpkeepCard({
  e,
  onAdd,
  onEdit,
}: {
  e: EquipmentDetail;
  onAdd: (kind?: CareKind) => void;
  onEdit: (rule: UpkeepRow["rule"]) => void;
}) {
  const rules = useRules(scopeOf(e));
  const status = useCareStatus(scopeOf(e));
  const create = useCreateRule();
  const today = useToday();
  const log = useLogUpkeep(e);
  const [logging, setLogging] = useState<{ kind: CareKind; text: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stopped = e.status === "retired";
  const list = rules.data ?? [];
  const rows = upkeepRows(list, status.data?.flatMap((g) => g.kinds) ?? []);
  if (!(e.kind === "tool" || list.length > 0)) return null;

  const quick = (kind: CareKind, every_days: number) => {
    setError(null);
    create.mutate(
      { scope_type: "equipment", scope_id: e.id, kind, every_days },
      { onError: (err) => setError(errorText(err)) },
    );
  };

  return (
    <section className="stack-tight" aria-label={P.upkeep}>
      <div className="section-h">
        <h2>{P.upkeep}</h2>
        {list.length > 0 && !stopped && (
          <button type="button" className="link-button" onClick={() => onAdd()}>
            {U.add}
          </button>
        )}
      </div>
      <Card>
        {list.length === 0 ? (
          <>
            <div className="upkeep-empty">
              <strong>{P.upkeepEmptyTitle}</strong>
              <p className="muted">{P.upkeepEmptyBody}</p>
            </div>
            {!stopped && (
              <div className="upkeep-chips">
                <button
                  type="button"
                  className="chip-button"
                  disabled={create.isPending}
                  onClick={() => quick("calibrate", 14)}
                >
                  {U.calibrateChip}
                </button>
                <button
                  type="button"
                  className="chip-button"
                  disabled={create.isPending}
                  onClick={() => quick("clean", 30)}
                >
                  {U.cleanChip}
                </button>
                <button type="button" className="chip-button" onClick={() => onAdd("custom")}>
                  {U.otherChip}
                </button>
              </div>
            )}
          </>
        ) : (
          rows.map((r) => (
            <Row
              key={r.rule.id}
              lead={<Icon name={CARE_ICON[r.rule.kind]} size={20} />}
              title={kindLabel(r.rule.kind, r.rule.text)}
              sub={
                <span className="upkeep-sub">
                  <span>{intervalLine(r, today)}</span>
                  <span>{lastLine(r)}</span>
                </span>
              }
              dim={stopped}
              side={
                stopped ? undefined : (
                  <span className="upkeep-side">
                    <button type="button" className="link-button" onClick={() => onEdit(r.rule)}>
                      {U.edit}
                    </button>
                    <button
                      type="button"
                      className="button-soft"
                      onClick={() => setLogging({ kind: r.rule.kind, text: r.rule.text })}
                    >
                      {U.log}
                    </button>
                  </span>
                )
              }
            />
          ))
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </Card>
      {logging && (
        <UpkeepLogSheet
          open
          equipment={e}
          kind={logging.kind}
          text={logging.text}
          onClose={() => setLogging(null)}
          onSubmit={log}
        />
      )}
    </section>
  );
}
