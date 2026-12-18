import { BUILTIN_TEMPLATES, type TemplateView } from "@rhizel/shared";
import { useState } from "react";
import { type TemplateSaved, useNodeTemplates } from "../../api/nodeQueries";
import { strings } from "../../strings";
import { Row } from "../kit";
import { loadErrorText } from "../SaveForm";
import { Skeleton } from "../Skeleton";
import { useToast } from "../Toast";
import { TemplateEditor } from "./TemplateEditor";
import { UpdateNodesSheet } from "./UpdateNodesSheet";

const T = strings.nodes.templates;

/** The row's second line: "Soil pot · 2 nodes". */
const sub = (t: TemplateView) => `${strings.nodes.pot.potTypeWords[t.pot_type]} · ${T.nodes(t.node_count)}`;

/** A template to start a new one from: a copy of a built-in, or the soil pot. */
const draftOf = (from: TemplateView, name: string): TemplateView => ({
  ...from,
  id: null,
  key: "",
  builtin: false,
  name,
  node_count: 0,
});

/** Settings › Nodes › Templates: the grower's own on top, the built-ins (read-only, Duplicate) below. */
export function TemplatesTab({ creating, onCreatingDone }: { creating: boolean; onCreatingDone: () => void }) {
  const q = useNodeTemplates();
  const toast = useToast();
  const [editing, setEditing] = useState<TemplateView | null>(null);
  const [updating, setUpdating] = useState<TemplateSaved | null>(null);
  if (q.isPending) return <Skeleton kind="rows" rows={3} />;
  if (q.isError)
    return (
      <p className="form-error" role="alert">
        {loadErrorText(q.error)}
      </p>
    );
  const own = q.data.filter((t) => !t.builtin);
  const builtIn = q.data.filter((t) => t.builtin);
  const edit = creating ? draftOf(BUILTIN_TEMPLATES.soil_pot, "") : editing;
  const close = () => {
    setEditing(null);
    onCreatingDone();
  };
  return (
    <>
      {own.length > 0 && (
        <section aria-label={T.yours} className="stack-tight">
          <h2 className="settings-group-title">{T.yours}</h2>
          <div className="kit-card">
            {own.map((t) => (
              <Row
                key={t.key}
                lead={<span aria-hidden="true">{t.icon}</span>}
                title={t.name}
                sub={sub(t)}
                chevron
                onClick={() => setEditing(t)}
              />
            ))}
          </div>
        </section>
      )}
      <section aria-label={T.builtIn} className="stack-tight">
        <h2 className="settings-group-title">{T.builtIn}</h2>
        <div className="kit-card">
          {builtIn.map((t) => (
            <Row
              key={t.key}
              lead={<span aria-hidden="true">{t.icon}</span>}
              title={t.name}
              sub={T.nodes(t.node_count)}
              side={
                <button
                  type="button"
                  className="link-button"
                  aria-label={`${T.duplicate} ${t.name}`}
                  onClick={() => setEditing(draftOf(t, T.duplicateOf(t.name)))}
                >
                  {T.duplicate}
                </button>
              }
            />
          ))}
        </div>
      </section>
      {edit && (
        <TemplateEditor
          template={edit}
          onClose={close}
          onSaved={(saved) => {
            close();
            toast.show(strings.nodes.pot.saved(saved.template.name));
            if (saved.nodes.some((n) => n.changes.length > 0)) setUpdating(saved);
          }}
        />
      )}
      {updating && <UpdateNodesSheet saved={updating} onClose={() => setUpdating(null)} />}
    </>
  );
}
