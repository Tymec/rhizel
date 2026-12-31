import { type NodeListItem, PASSIVE_POT_TYPES, type PotType, type SimKind } from "@rhizel/shared";
import { useState } from "react";
import { Link } from "react-router";
import { usePatchSettings, useSettings } from "../../api/careQueries";
import { type SimView, useAddSim, useRemoveSim, useSims } from "../../api/devQueries";
import { useNodes } from "../../api/nodeQueries";
import { SelectField } from "../../components/fields";
import { Icon } from "../../components/icons";
import { Card, EmptyBox, Row } from "../../components/kit";
import { LiveDot } from "../../components/nodes/NodeRow";
import { liveLine, nodeName } from "../../components/nodes/nodeWords";
import { errorText, loadErrorText } from "../../components/SaveForm";
import { Sheet } from "../../components/Sheet";
import { Skeleton } from "../../components/Skeleton";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { FeedbackSummaryCard } from "../../feedback/FeedbackList";
import { openFeedback } from "../../feedback/useShake";
import { strings } from "../../strings";
import { useWide } from "../../useWide";

const D = strings.developer;
const G = strings.styleGuide;

/** The faults on a simulated node, in a few words: "water_temp = 50, ec silent". */
function faults(s: SimView): string {
  return [
    ...Object.entries(s.overrides).map(([e, o]) => (o.drop ? `${e} silent` : `${e} = ${o.value ?? "…"}`)),
    ...Object.entries(s.drift).map(([e, v]) => `${e} drifts ${v}/h`),
    ...(s.offline_until ? ["offline"] : []),
  ].join(", ");
}

/** Settings › Developer (M2): simulated nodes and the fault script. */
export function Developer() {
  const wide = useWide();
  const sims = useSims();
  const nodes = useNodes();
  const add = useAddSim();
  const toast = useToast();
  const tz = useSettings().data?.timezone ?? "UTC";
  const [removing, setRemoving] = useState<string | null>(null);
  const byId = new Map((nodes.data ?? []).map((n) => [n.id, n]));
  const [potType, setPotType] = useState<PotType>("soil_pot");
  const create = (kind: SimKind) =>
    add.mutate(kind === "pot" ? { kind, potType } : { kind }, {
      onSuccess: () => toast.show(D.added),
      onError: (err) => toast.show(errorText(err)),
    });
  return (
    <>
      <div className="stack-tight">
        <Card>
          <Row to="/settings/developer/style-guide" title={G.title} sub={G.sub} chevron />
        </Card>
        <FeedbackSummaryCard />
        {!wide && (
          <button type="button" className="link-button settings-add dev-send-feedback" onClick={() => openFeedback()}>
            {strings.feedback.button}
          </button>
        )}
      </div>
      <section aria-label={D.sims} className="stack-tight">
        <h2 className="settings-group-title">{D.sims}</h2>
        {sims.isPending ? (
          <Skeleton kind="rows" rows={2} />
        ) : sims.isError ? (
          <p className="form-error" role="alert">
            {loadErrorText(sims.error)}
          </p>
        ) : sims.data.length === 0 ? (
          <EmptyBox icon="node" text={D.none} />
        ) : (
          <div className="kit-card">
            {sims.data.map((s) => (
              <SimRow key={s.id} s={s} n={byId.get(s.id)} tz={tz} onRemove={() => setRemoving(s.id)} />
            ))}
          </div>
        )}
        <SelectField label={D.potType} value={potType} onChange={(v) => setPotType(v as PotType)}>
          {PASSIVE_POT_TYPES.map((t) => (
            <option key={t} value={t}>
              {strings.nodes.pot.potTypes[t]}
            </option>
          ))}
        </SelectField>
        <div className="dev-add">
          <button type="button" className="button-soft" disabled={add.isPending} onClick={() => create("unit")}>
            {D.addUnit}
          </button>
          <button type="button" className="button-soft" disabled={add.isPending} onClick={() => create("pot")}>
            {D.addPot}
          </button>
          <button type="button" className="button-soft" disabled={add.isPending} onClick={() => create("rack")}>
            {strings.safety.addRackSim}
          </button>
          <button type="button" className="button-soft" disabled={add.isPending} onClick={() => create("bus_member")}>
            {strings.safety.addBusMemberSim}
          </button>
        </div>
        <p className="muted small">{D.fence}</p>
      </section>
      <NotifyTestSystems />
      <section aria-label={D.script} className="stack-tight">
        <h2 className="settings-group-title">{D.script}</h2>
        <div className="kit-card kit-card-pad settings-row">
          <p className="small settings-intro">{D.scriptIntro}</p>
          <code className="dev-code">{D.scriptExample}</code>
          <Link to="/settings/assistants" className="settings-inline-link">
            <Icon name="key" size={16} />
            <span>{D.makeKey}</span>
            <Icon name="forward" size={15} />
          </Link>
        </div>
      </section>
      {removing && <RemoveSim id={removing} onClose={() => setRemoving(null)} />}
    </>
  );
}

function SimRow({ s, n, tz, onRemove }: { s: SimView; n?: NodeListItem; tz: string; onRemove: () => void }) {
  const f = faults(s);
  return (
    <div className="kit-row dev-sim">
      <Link to={`/nodes/${s.id}`} className="dev-sim-link">
        <LiveDot liveness={n?.liveness ?? "unknown"} />
        <span className="kit-row-main">
          <span className="kit-row-title ellipsis">
            {n ? nodeName(n) : s.id}
            <span className="badge badge-plain node-sim">{strings.nodes.simulated}</span>
          </span>
          <span className="kit-row-sub ellipsis">{n ? liveLine(n, tz) : s.kind}</span>
          {f && <span className="kit-row-sub ellipsis">{f}</span>}
        </span>
      </Link>
      <button type="button" className="icon-button" aria-label={D.remove(s.id)} onClick={onRemove}>
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}

function RemoveSim({ id, onClose }: { id: string; onClose: () => void }) {
  const remove = useRemoveSim();
  const toast = useToast();
  return (
    <Sheet
      open
      title={D.remove(id)}
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button-danger"
          disabled={remove.isPending}
          onClick={() =>
            remove.mutate(id, {
              onSuccess: () => {
                toast.show(D.removed);
                onClose();
              },
              onError: (err) => toast.show(errorText(err)),
            })
          }
        >
          {D.removeConfirm}
        </button>
      }
    >
      <p className="muted">{D.removeHint}</p>
    </Sheet>
  );
}

/** Alerts of test systems notify too (M5a): off by default, so simulated data never wakes anyone. */
function NotifyTestSystems() {
  const s = useSettings().data;
  const save = usePatchSettings();
  const toast = useToast();
  if (!s) return null;
  return (
    <div className="kit-card dev-switch-card switch-row">
      <span className="switch-row-text">
        <b>{D.notifyTest}</b>
        <small className="muted">{D.notifyTestHint}</small>
      </span>
      <Switch
        label={D.notifyTest}
        on={s.notify_test_systems}
        disabled={save.isPending}
        onChange={(on) => save.mutate({ notify_test_systems: on }, { onError: (err) => toast.show(errorText(err)) })}
      />
    </div>
  );
}
