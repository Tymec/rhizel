import { type BindingInput, isRiskyEntity, type NodeView } from "@rhizel/shared";
import { useEffect, useMemo, useState } from "react";
import { subscribeLive } from "../../api/liveEvents";
import { useAdoptNode, useIdentifyNode, useSimTrigger, useVerifyBindings } from "../../api/nodeQueries";
import { useNotify } from "../../api/notifyQueries";
import { strings } from "../../strings";
import { TextField } from "../fields";
import { Badge } from "../kit";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { BindingsEditor, useAllRacks } from "./BindingsEditor";
import { nodeName, roleWord, sensorName } from "./nodeWords";

const A = strings.nodes.adopt;
const B = strings.nodes.bindings;

/**
 * 3-step Adoption Wizard (M5b design §4.1):
 * 1. Identify & place (Blink light, Name, optional Rack)
 * 2. Assign sensors (Quick-pick System + per-entity targeting + WS-ALR-05 gate)
 * 3. Optional WS-VER-01b live trigger check (auto-skipped if no bound binary sensors)
 */
export function AdoptSheet({ node, onClose }: { node: NodeView; onClose: () => void }) {
  const adopt = useAdoptNode(node.id);
  const identify = useIdentifyNode(node.id);
  const verify = useVerifyBindings(node.id);
  const simTrigger = useSimTrigger(node.id);
  const notify = useNotify();
  const racks = useAllRacks().data ?? [];
  const toast = useToast();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState(node.name ?? "");
  const [rackId, setRackId] = useState<string>(node.rack_id ?? "");
  const [bindings, setBindings] = useState<Record<string, BindingInput | null>>(() => {
    const init: Record<string, BindingInput | null> = {};
    for (const e of node.entities) {
      if (!e.gone && e.binding) {
        init[e.id] = {
          entity_id: e.id,
          target_type: e.binding.target_type,
          target_id: e.binding.target_id,
          role: e.binding.role,
        };
      }
    }
    return init;
  });

  const boundList = useMemo(() => Object.values(bindings).filter((b): b is BindingInput => b !== null), [bindings]);
  const binaryToVerify = useMemo(
    () =>
      node.entities.filter(
        (e) => !e.gone && e.kind === "binary_sensor" && bindings[e.id] !== null && bindings[e.id] !== undefined,
      ),
    [node.entities, bindings],
  );

  // Track initial boolean values & triggered state for step 3 (WS-VER-01b)
  const [initialVals, setInitialVals] = useState<Record<string, number | null>>({});
  const [triggered, setTriggered] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (step !== 3) return;
    const init: Record<string, number | null> = {};
    for (const e of binaryToVerify) {
      init[e.id] = typeof e.value === "boolean" ? (e.value ? 1 : 0) : null;
    }
    setInitialVals(init);
    return subscribeLive((ev) => {
      if (ev.type !== "sample" || ev.node_id !== node.id) return;
      if (!binaryToVerify.some((e) => e.id === ev.entity_id)) return;
      if (ev.value === null) return;
      setTriggered((prev) => {
        const start = init[ev.entity_id];
        if (start === null || ev.value !== start) {
          return { ...prev, [ev.entity_id]: true };
        }
        return prev;
      });
    });
  }, [step, node.id, binaryToVerify]);

  const bindsRisky = boundList.some((b) => {
    const e = node.entities.find((x) => x.id === b.entity_id);
    return e ? isRiskyEntity({ kind: e.kind, class: e.class ?? undefined }) : false;
  });
  const pushBlocked = bindsRisky && notify.data !== undefined && !notify.data.push_ready;
  const hasAnyBinary = useMemo(() => node.entities.some((e) => !e.gone && e.kind === "binary_sensor"), [node.entities]);
  const totalSteps = (step === 1 ? hasAnyBinary : binaryToVerify.length > 0) ? 3 : 2;
  const triggeredIds = Object.entries(triggered)
    .filter(([, ok]) => ok)
    .map(([id]) => id);

  const commitAdopt = async () => {
    await adopt.mutateAsync({
      name: name.trim(),
      rack_id: rackId || null,
      bindings: boundList,
    });
    if (binaryToVerify.length > 0) {
      setStep(3);
    } else {
      toast.show(A.done);
      onClose();
    }
  };

  const finishVerify = async () => {
    if (triggeredIds.length > 0) {
      await verify.mutateAsync({ entities: triggeredIds });
      toast.show(A.verified(triggeredIds.length));
    } else {
      toast.show(A.done);
    }
    onClose();
  };

  const footer =
    step === 1 ? (
      <button type="button" className="button-main" disabled={!name.trim()} onClick={() => setStep(2)}>
        {A.next}
      </button>
    ) : step === 2 ? (
      <div className="sheet-buttons">
        <button type="button" className="button-soft" onClick={() => setStep(1)}>
          {A.back}
        </button>
        <button
          type="button"
          className="button-main"
          disabled={adopt.isPending || pushBlocked}
          onClick={() => void commitAdopt().catch((err) => toast.show(errorText(err)))}
        >
          {binaryToVerify.length > 0 ? A.saveAndCheck : A.finishSetup}
        </button>
      </div>
    ) : (
      <div className="sheet-buttons">
        <button
          type="button"
          className="button-soft"
          onClick={() => {
            toast.show(A.skipped);
            onClose();
          }}
        >
          {A.skip}
        </button>
        <button
          type="button"
          className="button-main"
          disabled={verify.isPending || triggeredIds.length === 0}
          onClick={() => void finishVerify().catch((err) => toast.show(errorText(err)))}
        >
          {A.finish}
        </button>
      </div>
    );

  return (
    <Sheet
      open
      title={A.title}
      sub={`${nodeName(node)} · ${A.stepOf(step, totalSteps)}`}
      onClose={onClose}
      footer={footer}
    >
      <div className="stack">
        <div className="wizard-dots node-wizard-dots" aria-hidden="true">
          {Array.from({ length: totalSteps }, (_, idx) => {
            const n = idx + 1;
            const cls = n < step ? "wizard-dot done" : n === step ? "wizard-dot active" : "wizard-dot";
            return <span key={n} className={cls} />;
          })}
        </div>
        {step === 1 && (
          <div className="stack">
            <div className="kit-card">
              <div className="kit-row">
                <span className="kit-row-main">
                  <span className="kit-row-title">{node.id}</span>
                  <span className="kit-row-sub">
                    {roleWord(node.role)} · {node.liveness}
                  </span>
                </span>
                <button
                  type="button"
                  className="button-outline node-row-action"
                  disabled={identify.isPending || node.liveness !== "online"}
                  onClick={() =>
                    identify.mutate(10, {
                      onSuccess: () => toast.show(strings.nodes.page.blinking),
                      onError: (err) => toast.show(errorText(err)),
                    })
                  }
                >
                  {A.blinkLight}
                </button>
              </div>
            </div>

            <TextField
              label={A.nodeName}
              required
              value={name}
              onChange={setName}
              placeholder={A.nodeNamePlaceholder}
            />

            {racks.length > 0 && (
              <label className="field">
                <span className="field-label">{B.rack}</span>
                <select className="field-input" value={rackId} onChange={(e) => setRackId(e.target.value)}>
                  <option value="">{B.noRack}</option>
                  {racks.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}

        {step === 2 && <BindingsEditor node={node} bindings={bindings} onChange={setBindings} />}

        {step === 3 && (
          <div className="stack">
            <p className="muted small node-sheet-intro">{A.triggerHint}</p>
            <div className="kit-card">
              {binaryToVerify.map((e) => {
                const ok = Boolean(triggered[e.id]);
                return (
                  <div key={e.id} className="kit-row">
                    <span className="kit-row-main">
                      <span className="kit-row-title">{sensorName(e)}</span>
                      <span className="kit-row-sub">
                        {ok ? A.triggered : initialVals[e.id] === null ? A.waitingSignal : A.waitingChange}
                      </span>
                    </span>
                    {ok ? (
                      <Badge tone="ok">{A.verifiedBadge}</Badge>
                    ) : node.simulated ? (
                      <button
                        type="button"
                        className="button-outline node-row-action"
                        disabled={simTrigger.isPending}
                        onClick={() =>
                          simTrigger.mutate(e.id, {
                            onError: (err) => toast.show(errorText(err)),
                          })
                        }
                      >
                        {A.simulate}
                      </button>
                    ) : (
                      <Badge tone="plain">{A.waitingBadge}</Badge>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** Standalone WS-VER-01b trigger check sheet launched from an Unverified sensor badge on Node detail. */
export function VerifySheet({ node, onClose }: { node: NodeView; onClose: () => void }) {
  const verify = useVerifyBindings(node.id);
  const simTrigger = useSimTrigger(node.id);
  const toast = useToast();
  const binaryBound = useMemo(
    () => node.entities.filter((e) => !e.gone && e.kind === "binary_sensor" && e.bound),
    [node.entities],
  );
  const [triggered, setTriggered] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const init: Record<string, number | null> = {};
    for (const e of binaryBound) {
      init[e.id] = typeof e.value === "boolean" ? (e.value ? 1 : 0) : null;
    }
    return subscribeLive((ev) => {
      if (ev.type !== "sample" || ev.node_id !== node.id) return;
      if (!binaryBound.some((e) => e.id === ev.entity_id) || ev.value === null) return;
      if (init[ev.entity_id] === null || ev.value !== init[ev.entity_id]) {
        setTriggered((prev) => ({ ...prev, [ev.entity_id]: true }));
      }
    });
  }, [node.id, binaryBound]);

  const triggeredIds = Object.entries(triggered)
    .filter(([, ok]) => ok)
    .map(([id]) => id);

  return (
    <Sheet
      open
      title={A.verifyTitle}
      sub={nodeName(node)}
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button-main"
          disabled={verify.isPending || triggeredIds.length === 0}
          onClick={() =>
            verify.mutate(
              { entities: triggeredIds },
              {
                onSuccess: () => {
                  toast.show(A.verified(triggeredIds.length));
                  onClose();
                },
                onError: (err) => toast.show(errorText(err)),
              },
            )
          }
        >
          {strings.nodes.save}
        </button>
      }
    >
      <div className="stack">
        <p className="muted small node-sheet-intro">{A.verifyHint}</p>
        <div className="kit-card">
          {binaryBound.map((e) => {
            const ok = Boolean(triggered[e.id]) || Boolean(e.binding?.verified_at);
            return (
              <div key={e.id} className="kit-row">
                <span className="kit-row-main">
                  <span className="kit-row-title">{sensorName(e)}</span>
                  <span className="kit-row-sub">
                    {triggered[e.id] ? A.triggered : e.binding?.verified_at ? A.alreadyVerified : A.waitingMore}
                  </span>
                </span>
                {ok ? (
                  <Badge tone="ok">{A.verifiedBadge}</Badge>
                ) : node.simulated ? (
                  <button
                    type="button"
                    className="button-outline node-row-action"
                    disabled={simTrigger.isPending}
                    onClick={() => simTrigger.mutate(e.id, { onError: (err) => toast.show(errorText(err)) })}
                  >
                    {A.simulate}
                  </button>
                ) : (
                  <Badge tone="plain">{A.waitingBadge}</Badge>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </Sheet>
  );
}
