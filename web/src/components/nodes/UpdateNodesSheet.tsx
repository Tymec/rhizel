import { useState } from "react";
import { type TemplateChange, type TemplateSaved, useApplyTemplate } from "../../api/nodeQueries";
import { strings } from "../../strings";
import { errorText } from "../SaveForm";
import { Sheet, SheetFooter } from "../Sheet";
import { useToast } from "../Toast";

const T = strings.nodes.templates;
const P = strings.nodes.pot;

/** One change in the node's words: "Wake every 3 h → 1 h". The server sends short words; the app dresses them. */
export function changeWords(c: TemplateChange, soil: boolean): string {
  const label = T.fields[c.field] ?? c.field;
  const seconds = (v: string) => (/^\d+ s$/.test(v) ? strings.nodes.wakeLabel(Number.parseInt(v, 10)) : v);
  if (c.field === "report_s") return `${label} ${seconds(c.from)} → ${seconds(c.to)}`;
  if (c.field === "button") {
    const w = P.buttons(soil);
    return `${label} ${w[c.from] ?? c.from} → ${w[c.to] ?? c.to}`;
  }
  if (c.field === "light") return label;
  return `${label} ${c.from} → ${c.to}`;
}

/** After saving a template nodes use: which of them get the new settings. Nothing changes until you say so. */
export function UpdateNodesSheet({ saved, onClose }: { saved: TemplateSaved; onClose: () => void }) {
  const apply = useApplyTemplate();
  const toast = useToast();
  const rows = saved.nodes.filter((n) => n.changes.length > 0);
  const [picked, setPicked] = useState<Set<string>>(new Set(rows.map((n) => n.node_id)));
  const soil = saved.template.pot_type === "soil_pot";
  const ref = saved.template.id ? { id: saved.template.id } : null;
  const go = () => {
    if (!ref) return;
    apply.mutate(
      { template: ref, node_ids: [...picked] },
      { onSuccess: onClose, onError: (err) => toast.show(errorText(err)) },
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
          <label key={n.node_id} className="kit-row">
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
              <span className="kit-row-title">{n.name ?? n.node_id}</span>
              <span className="kit-row-sub">
                {n.edited && `${T.update.editedSince} · `}
                {n.changes.map((c) => changeWords(c, soil)).join(" · ")}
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
