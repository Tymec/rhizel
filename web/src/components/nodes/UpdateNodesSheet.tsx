import type { PotType } from "@rhizel/shared";
import { useState } from "react";
import { type TemplateChange, type TemplateSaved, useApplyTemplate } from "../../api/nodeQueries";
import { strings } from "../../strings";
import { errorText } from "../SaveForm";
import { Sheet, SheetFooter } from "../Sheet";
import { useToast } from "../Toast";

const T = strings.nodes.templates;
const P = strings.nodes.pot;

const unsetWord = P.unset;

/** A trigger as the server sends it ("now", "after_days:2", "off") in words. */
const triggerWords = (v: string): string => {
  const W = P.triggerWords;
  if (v.startsWith("after_days:")) return W.afterDays(Number.parseInt(v.slice(11), 10));
  return v === "now" ? W.now : v === "off" ? W.off : W.unset;
};

/** One change in the node's words: "Wake every 3 h → 1 h". The server sends raw values; the app dresses them. */
function changeWords(c: TemplateChange, potType: PotType): string {
  const soil = potType === "soil_pot";
  const arrow = (label: string, from: string, to: string) => `${label} ${from} → ${to}`;
  switch (c.field) {
    case "report_s": {
      const seconds = (v: string) => strings.nodes.wakeLabel(Number.parseInt(v, 10));
      return arrow(T.fields.report_s ?? c.field, seconds(c.from), seconds(c.to));
    }
    case "button": {
      const w = P.buttons(soil);
      return arrow(T.fields.button ?? c.field, w[c.from] ?? unsetWord, w[c.to] ?? unsetWord);
    }
    case "trigger":
      return arrow(`${P.trigger(potType)}:`, triggerWords(c.from), triggerWords(c.to));
    case "ports": {
      const [fa, fb] = c.from.split(",");
      const [ta, tb] = c.to.split(",");
      const kind = (k: string | undefined) => P.portKinds[k ?? ""] ?? unsetWord;
      return [
        [P.portA, fa, ta],
        [P.portB, fb, tb],
      ]
        .filter(([, f, t]) => f !== t)
        .map(([label, f, t]) => `${label}: ${kind(f)} → ${kind(t)}`)
        .join(" · ");
    }
    case "light":
      return T.fields.light ?? c.field;
    default:
      return `${T.fields[c.field] ?? c.field} ${c.from} → ${c.to}`;
  }
}

/** After saving a template nodes use: which of them get the new settings. Nothing changes until you say so. */
export function UpdateNodesSheet({ saved, onClose }: { saved: TemplateSaved; onClose: () => void }) {
  const apply = useApplyTemplate();
  const toast = useToast();
  const rows = saved.nodes.filter((n) => n.changes.length > 0);
  const [picked, setPicked] = useState<Set<string>>(new Set(rows.map((n) => n.node_id)));
  const ref = saved.template.id ? { id: saved.template.id } : null;
  const go = () => {
    if (!ref) return;
    apply.mutate(
      { template: ref, node_ids: [...picked] },
      {
        onSuccess: () => {
          toast.show(T.update.done(picked.size));
          onClose();
        },
        onError: (err) => toast.show(errorText(err)),
      },
    );
  };
  return (
    <Sheet
      open
      title={T.update.title(rows.length)}
      sub={T.update.sub(saved.template.name)}
      onClose={onClose}
      closeLabel={strings.actions.cancel}
    >
      <p className="muted">{T.update.body}</p>
      <div className="kit-card">
        {rows.map((n) => (
          <label key={n.node_id} className="kit-row select-row">
            <input
              type="checkbox"
              checked={picked.has(n.node_id)}
              onChange={(e) =>
                setPicked((p) => {
                  const next = new Set(p);
                  if (e.target.checked) next.add(n.node_id);
                  else next.delete(n.node_id);
                  return next;
                })
              }
            />
            <span className="kit-row-main">
              <span className="kit-row-title">{n.name ?? strings.nodes.role.pot}</span>
              <span className="kit-row-sub">
                {n.edited && `${T.update.editedSince} · `}
                {n.changes.map((c) => changeWords(c, saved.template.pot_type)).join(" · ")}
              </span>
            </span>
          </label>
        ))}
      </div>
      <p className="muted small">{T.update.note}</p>
      <SheetFooter>
        <button type="button" className="button-soft" onClick={onClose}>
          {T.update.notNow}
        </button>
        <button type="button" className="button-main" disabled={picked.size === 0 || apply.isPending} onClick={go}>
          {T.update.submit(picked.size)}
        </button>
      </SheetFooter>
    </Sheet>
  );
}
