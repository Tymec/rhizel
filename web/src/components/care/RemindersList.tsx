import { CARE_KINDS, type CareKind, EQUIPMENT_CARE_KINDS, RESERVOIR_KINDS } from "@rhizel/shared";
import { useState } from "react";
import { type Rule, type Scope, useCreateRule, useDeleteRule, usePatchRule, useRules } from "../../api/careQueries";
import { strings } from "../../strings";
import { SelectField, TextField } from "../fields";
import { Card, Row, Segmented } from "../kit";
import { errorText } from "../SaveForm";
import { Sheet, SheetFooter } from "../Sheet";
import { Stepper } from "../Stepper";
import { kindLabel } from "./careWords";

const ruleSub = (r: Rule) =>
  !r.enabled
    ? strings.reminders.off
    : r.every_days === null
      ? strings.care.noReminder
      : `${strings.care.every(r.every_days)}${r.learn ? ` · ${strings.reminders.learns}` : ""}`;

/** Each care kind of a scope with its interval or "no reminder", and an editor (UI design §6.5, §7). */
export function RemindersList({ scope }: { scope: Scope }) {
  const rules = useRules(scope);
  const [editing, setEditing] = useState<Rule | "new" | null>(null);
  const list = rules.data ?? [];
  return (
    <section className="stack-tight" aria-label={strings.reminders.title}>
      <div className="section-h">
        <h2>{strings.reminders.title}</h2>
        <button type="button" className="link-button" onClick={() => setEditing("new")}>
          {strings.reminders.add}
        </button>
      </div>
      {list.length > 0 && (
        <Card>
          {list.map((r) => (
            <Row
              key={r.id}
              title={kindLabel(r.kind, r.text)}
              sub={ruleSub(r)}
              side={
                <button type="button" className="link-button" onClick={() => setEditing(r)}>
                  {strings.reminders.edit}
                </button>
              }
            />
          ))}
        </Card>
      )}
      <Sheet
        open={editing !== null}
        title={
          editing === "new"
            ? strings.reminders.add
            : editing
              ? strings.reminders.editTitle(kindLabel(editing.kind, editing.text))
              : ""
        }
        onClose={() => setEditing(null)}
      >
        {editing && (
          <RuleForm
            scope={scope}
            rule={editing === "new" ? null : editing}
            taken={list}
            onDone={() => setEditing(null)}
          />
        )}
      </Sheet>
    </section>
  );
}

/** The interval a new reminder starts at: equipment cleaning is monthly, everything else weekly. */
const defaultDays = (scope: Scope, kind?: CareKind) => (scope.type === "equipment" && kind === "clean" ? 30 : 7);

/** The reminder form: a new one (kinds not yet taken, `initialKind` chosen) or an existing rule's interval. */
export function RuleForm({
  scope,
  rule,
  taken,
  initialKind,
  onDone,
}: {
  scope: Scope;
  rule: Rule | null;
  taken: Rule[];
  initialKind?: CareKind;
  onDone: () => void;
}) {
  const patch = usePatchRule();
  const create = useCreateRule();
  const remove = useDeleteRule();
  const free = (scope.type === "equipment" ? EQUIPMENT_CARE_KINDS : CARE_KINDS).filter(
    (k) =>
      (k === "custom" || !taken.some((r) => r.kind === k)) && !(scope.type === "plant" && RESERVOIR_KINDS.includes(k)),
  );
  const [kind, setKind] = useState<CareKind>(rule?.kind ?? initialKind ?? free[0] ?? "custom");
  const [text, setText] = useState(rule?.text ?? "");
  const [mode, setMode] = useState<"remind" | "none">(rule && rule.every_days === null ? "none" : "remind");
  const [days, setDays] = useState(rule?.every_days ?? defaultDays(scope, rule?.kind ?? initialKind ?? free[0]));
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = patch.isPending || create.isPending || remove.isPending;
  const every = mode === "none" ? null : days;

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      onDone();
    } catch (err) {
      setError(errorText(err));
    }
  };
  const save = () =>
    run(() =>
      rule
        ? patch.mutateAsync({ id: rule.id, patch: { every_days: every } })
        : create.mutateAsync({
            scope_type: scope.type,
            scope_id: scope.id,
            kind,
            every_days: every,
            ...(kind === "custom" ? { text: text.trim() } : {}),
          }),
    );

  return (
    <>
      {!rule && (
        <>
          <SelectField
            label={strings.reminders.kind}
            value={kind}
            onChange={(v) => {
              setKind(v as CareKind);
              if (!touched) setDays(defaultDays(scope, v as CareKind));
            }}
          >
            {free.map((k) => (
              <option key={k} value={k}>
                {strings.careKinds[k]}
              </option>
            ))}
          </SelectField>
          {kind === "custom" && <TextField label={strings.reminders.text} required value={text} onChange={setText} />}
        </>
      )}
      <Segmented
        label={strings.reminders.title}
        value={mode}
        onChange={setMode}
        options={[
          { value: "remind", label: strings.reminders.remind },
          { value: "none", label: strings.reminders.noReminder },
        ]}
      />
      {mode === "remind" && (
        <Stepper
          id="every"
          label={strings.reminders.days}
          value={days}
          onChange={(v) => {
            setTouched(true);
            setDays(v);
          }}
          step={1}
          min={1}
          max={365}
          unit="d"
          quick={[1, 3, 7, 14, 30]}
        />
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <SheetFooter>
        <div className="rule-actions">
          {rule?.source === "template" && (
            <button
              type="button"
              className="button-soft"
              disabled={busy}
              onClick={() => run(() => patch.mutateAsync({ id: rule.id, patch: { enabled: !rule.enabled } }))}
            >
              {rule.enabled ? strings.reminders.turnOff : strings.reminders.turnOn}
            </button>
          )}
          {rule?.source === "user" && (
            <button
              type="button"
              className="button-danger"
              disabled={busy}
              onClick={() => run(() => remove.mutateAsync(rule.id))}
            >
              {strings.reminders.delete}
            </button>
          )}
          <button
            type="button"
            className="button-main"
            disabled={busy || (!rule && kind === "custom" && !text.trim())}
            onClick={save}
          >
            {strings.actions.save}
          </button>
        </div>
      </SheetFooter>
    </>
  );
}
