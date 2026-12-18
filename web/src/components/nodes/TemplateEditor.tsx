import {
  BUILTIN_TEMPLATES,
  PASSIVE_POT_TYPES,
  type PotSettings,
  type PotType,
  type TemplateView,
} from "@rhizel/shared";
import { useEffect, useRef, useState } from "react";
import { type TemplateSaved, useDeleteTemplate, useSaveTemplate } from "../../api/nodeQueries";
import { strings } from "../../strings";
import { SelectField, TextField } from "../fields";
import { errorText } from "../SaveForm";
import { Sheet, SheetFooter } from "../Sheet";
import { useToast } from "../Toast";
import { PotSettingsFields, portChoices } from "./PotSettingsFields";

const T = strings.nodes.templates;
const ICONS = ["🪴", "🏺", "💧", "🫙", "🥛", "🌿", "🌱", "🍅", "🌶️", "🪻"];

/**
 * A template's editor: a sheet on the phone, a dialog on wide screens. `template.id === null` makes a new one
 * (a copy of a built-in starts like that); an own template's id edits it in place.
 */
export function TemplateEditor({
  template,
  onClose,
  onSaved,
}: {
  template: TemplateView;
  onClose: () => void;
  onSaved: (saved: TemplateSaved) => void;
}) {
  const save = useSaveTemplate();
  const isNew = template.id === null;
  const [name, setName] = useState(template.name);
  const [icon, setIcon] = useState(template.icon);
  const [potType, setPotType] = useState<PotType>(template.pot_type);
  const [settings, setSettings] = useState<PotSettings>({
    ports: template.ports,
    trigger: template.trigger,
    button: template.button,
    report_s: template.report_s,
    light: template.light,
  });
  const [error, setError] = useState<string | null>(null);
  const locked = !isNew && template.node_count > 0;

  /** Another pot type: ports that don't fit it fall back to the built-in's for that type. */
  const pickType = (t: PotType) => {
    setPotType(t);
    const fits = portChoices(t);
    const base = BUILTIN_TEMPLATES[t].ports;
    setSettings((s) => ({
      ...s,
      ports: {
        a: fits.includes(s.ports.a) ? s.ports.a : base.a,
        b: fits.includes(s.ports.b) ? s.ports.b : base.b,
      },
    }));
  };

  const submit = () => {
    setError(null);
    const body = { name: name.trim(), icon, pot_type: potType, ...settings };
    save.mutate({ id: template.id, body }, { onSuccess: onSaved, onError: (err) => setError(errorText(err)) });
  };

  return (
    <Sheet
      open
      title={isNew && !template.name ? T.newTitle : name || T.newTitle}
      sub={isNew ? undefined : T.usedBy(template.node_count)}
      onClose={onClose}
      closeLabel={strings.actions.cancel}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <TextField label={T.name} required focusFirst maxLength={40} value={name} onChange={setName} />
        <SelectField label={T.icon} value={icon} onChange={setIcon}>
          {(ICONS.includes(icon) ? ICONS : [icon, ...ICONS]).map((i) => (
            <option key={i} value={i}>
              {i}
            </option>
          ))}
        </SelectField>
        <div className="stack-tight">
          <span className="kit-row-title">{T.potType}</span>
          <div className="chip-row" role="group" aria-label={T.potType}>
            {PASSIVE_POT_TYPES.map((t) => (
              <button
                key={t}
                type="button"
                className="chip-button"
                aria-pressed={potType === t}
                disabled={locked}
                onClick={() => pickType(t)}
              >
                {strings.nodes.pot.potTypes[t]}
              </button>
            ))}
          </div>
          {locked && <small className="muted">{T.potTypeLocked}</small>}
        </div>
        <PotSettingsFields potType={potType} value={settings} onChange={setSettings} />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {!isNew && <DeleteTemplate template={template} onDeleted={onClose} />}
        <SheetFooter>
          <button type="button" className="button-soft" onClick={onClose}>
            {strings.actions.cancel}
          </button>
          <button type="button" className="button-main" disabled={!name.trim() || save.isPending} onClick={submit}>
            {T.save}
          </button>
        </SheetFooter>
      </form>
    </Sheet>
  );
}

/** Delete turns into an ask in place; nodes keep their own copy of the settings. */
function DeleteTemplate({ template, onDeleted }: { template: TemplateView; onDeleted: () => void }) {
  const del = useDeleteTemplate();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const ask = useRef<HTMLDivElement>(null);
  // The ask is taller than the button it replaces: bring it into view of a scrolled sheet.
  useEffect(() => {
    if (asking) ask.current?.scrollIntoView?.({ block: "nearest" });
  }, [asking]);
  if (!asking)
    return (
      <div>
        <button type="button" className="button-danger" onClick={() => setAsking(true)}>
          {T.delete}
        </button>
      </div>
    );
  return (
    <div ref={ask} className="card stack-tight">
      <p>
        <b>{T.deleteAsk(template.name)}</b>
      </p>
      <p className="muted">{T.deleteBody(template.node_count)}</p>
      {del.error && (
        <p className="form-error" role="alert">
          {errorText(del.error)}
        </p>
      )}
      <div className="area-delete-buttons">
        <button type="button" className="button-soft" onClick={() => setAsking(false)}>
          {strings.actions.cancel}
        </button>
        <button
          type="button"
          className="button-danger"
          disabled={del.isPending}
          onClick={() =>
            del.mutate(template.id as string, {
              onSuccess: () => {
                toast.show(T.deleted(template.name));
                onDeleted();
              },
            })
          }
        >
          {T.deleteConfirm}
        </button>
      </div>
    </div>
  );
}
