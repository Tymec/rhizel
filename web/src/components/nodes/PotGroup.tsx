import { BUILTIN_TEMPLATES, type NodeView, type TemplateRef, type TemplateView } from "@rhizel/shared";
import { useState } from "react";
import { useApplyTemplate, useNodeTemplates, usePatchNodePot, useSaveTemplate } from "../../api/nodeQueries";
import { strings } from "../../strings";
import { TextField } from "../fields";
import { Badge, Row } from "../kit";
import { errorText, loadErrorText } from "../SaveForm";
import { Sheet, SheetFooter } from "../Sheet";
import { Skeleton } from "../Skeleton";
import { useToast } from "../Toast";
import { ButtonChips, TriggerChips } from "./PotSettingsFields";
import { WakeEvery } from "./WakeEvery";

const N = strings.nodes;
const P = N.pot;
const A = N.adopt;

/**
 * A pot node's page: which template it came from, when a reading makes the care due, what the button does and
 * how often it wakes. Chips save at once; the node keeps its own copy of the settings.
 */
export function PotGroup({ n, next }: { n: NodeView; next: string | null }) {
  const pot = n.pot;
  const patch = usePatchNodePot(n.id);
  const toast = useToast();
  const [sheet, setSheet] = useState<"apply" | "save" | null>(null);
  if (!pot) return null;
  const save = (body: Parameters<typeof patch.mutate>[0]) =>
    patch.mutate(body, { onError: (err) => toast.show(errorText(err)) });
  const potType = pot.pot_type;
  return (
    <section aria-label={P.group} className="stack-tight">
      <div className="node-section-head">
        <h2 className="settings-group-title">{P.group}</h2>
        {potType && (
          <button type="button" className="link-button node-section-action" onClick={() => setSheet("apply")}>
            {P.applyLink}
          </button>
        )}
      </div>
      <div className="kit-card node-pot-card">
        {potType && pot.trigger && pot.button ? (
          <>
            <Row
              title={P.template}
              sub={pot.template ? `${pot.template.name}${pot.template.edited ? ` · ${P.edited}` : ""}` : P.templateOwn}
              side={
                <button type="button" className="link-button" onClick={() => setSheet("save")}>
                  {P.saveLink}
                </button>
              }
            />
            <div className="node-setting-block">
              <TriggerChips
                potType={potType}
                value={pot.trigger}
                disabled={patch.isPending}
                onChange={(trigger) => save({ trigger })}
              />
            </div>
            <div className="node-setting-block">
              <ButtonChips
                potType={potType}
                value={pot.button}
                disabled={patch.isPending}
                onChange={(button) => save({ button })}
              />
              <small className="muted">{P.buttonHint}</small>
            </div>
          </>
        ) : (
          <p className="muted small node-sheet-intro node-setting-block">{P.noPot}</p>
        )}
        <div className="node-setting-block">
          <span className="kit-row-title">{N.wakeEvery}</span>
          <WakeEvery id={n.id} value={n.report_s} />
          <small className="muted">{P.wakeHint}</small>
          {n.config?.pending && <p className="notice-warn small">{next ? N.appliesAtWake(next) : N.appliesSoon}</p>}
          {n.config?.rejected && <p className="notice-warn small">{N.rejected(n.config.rejected.join(", "))}</p>}
        </div>
      </div>
      {sheet === "apply" && potType && <ApplySheet n={n} onClose={() => setSheet(null)} />}
      {sheet === "save" && potType && <SaveSheet n={n} onClose={() => setSheet(null)} />}
    </section>
  );
}

const refOf = (t: TemplateView): TemplateRef => (t.builtin ? { builtin: t.pot_type } : { id: t.id as string });

/** Apply a template to this node: only templates of its pot's type. */
function ApplySheet({ n, onClose }: { n: NodeView; onClose: () => void }) {
  const list = useNodeTemplates();
  const apply = useApplyTemplate();
  const toast = useToast();
  const choices = (list.data ?? [])
    .filter((t) => t.pot_type === n.pot?.pot_type)
    .sort((a, b) => Number(a.builtin) - Number(b.builtin));
  // Starts on the node's own template, so the sheet shows what it uses now.
  const currentKey = n.pot?.template?.key ?? null;
  const [key, setKey] = useState<string | null>(currentKey);
  const chosen = choices.find((t) => t.key === key);
  return (
    <Sheet open title={P.applyTitle} sub={P.applySub} onClose={onClose} closeLabel={strings.actions.cancel}>
      <div className="stack">
        {list.isPending && <Skeleton kind="rows" rows={2} />}
        {list.isError && (
          <p className="form-error" role="alert">
            {loadErrorText(list.error)}
          </p>
        )}
        {list.isSuccess && choices.length === 0 && <p className="muted">{P.applyNone}</p>}
        <div className="kit-card" role="radiogroup" aria-label={P.applyTitle}>
          {choices.map((t) => (
            <Row
              key={t.key}
              lead={<span aria-hidden="true">{t.icon}</span>}
              title={t.name}
              sub={t.builtin ? A.builtIn : A.yours}
              badges={t.key === currentKey ? <Badge tone="plain">{P.current}</Badge> : undefined}
              radio
              current={key === t.key}
              onClick={() => setKey(t.key)}
            />
          ))}
        </div>
        <p className="muted small">{P.applyHint}</p>
        <SheetFooter>
          <button type="button" className="button-soft" onClick={onClose}>
            {strings.actions.cancel}
          </button>
          <button
            type="button"
            className="button-main"
            disabled={!chosen || (chosen.key === currentKey && !n.pot?.template?.edited) || apply.isPending}
            onClick={() =>
              chosen &&
              apply.mutate(
                { template: refOf(chosen), node_ids: [n.id] },
                {
                  onSuccess: () => {
                    toast.show(P.applied);
                    onClose();
                  },
                  onError: (err) => toast.show(errorText(err)),
                },
              )
            }
          >
            {P.applyAction}
          </button>
        </SheetFooter>
      </div>
    </Sheet>
  );
}

/** Save this node's own settings as a template for other pots of the same type. */
function SaveSheet({ n, onClose }: { n: NodeView; onClose: () => void }) {
  const save = useSaveTemplate();
  const toast = useToast();
  const [name, setName] = useState("");
  const pot = n.pot;
  if (!pot?.pot_type || !pot.ports || !pot.trigger || !pot.button) return null;
  const { pot_type, ports, trigger, button } = pot;
  const submit = () =>
    save.mutate(
      {
        id: null,
        body: {
          name: name.trim(),
          icon: BUILTIN_TEMPLATES[pot_type].icon,
          pot_type,
          ports,
          trigger,
          button,
          report_s: n.report_s ?? BUILTIN_TEMPLATES[pot_type].report_s,
          light: n.light_config ?? null,
        },
      },
      {
        onSuccess: () => {
          toast.show(P.saved(name.trim()));
          onClose();
        },
        onError: (err) => toast.show(errorText(err)),
      },
    );
  return (
    <Sheet open title={P.saveTitle} sub={P.saveSub} onClose={onClose} closeLabel={strings.actions.cancel}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) submit();
        }}
      >
        <TextField label={N.templates.name} required focusFirst maxLength={40} value={name} onChange={setName} />
        <SheetFooter>
          <button type="button" className="button-soft" onClick={onClose}>
            {strings.actions.cancel}
          </button>
          <button type="button" className="button-main" disabled={!name.trim() || save.isPending} onClick={submit}>
            {N.templates.save}
          </button>
        </SheetFooter>
      </form>
    </Sheet>
  );
}
