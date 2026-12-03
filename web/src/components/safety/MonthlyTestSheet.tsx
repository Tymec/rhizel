import type { SafetyProbeView } from "@rhizel/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSettings } from "../../api/careQueries";
import { subscribeLive } from "../../api/liveEvents";
import { useRecordSafetyTest, useSafetyTestMode, useSimSafetyTrigger } from "../../api/safetyQueries";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { formatCountdown, useNowMs } from "./timeFormat";

const S = strings.safety.sheet;

/**
 * Guided Monthly Sensor Test Sheet (WS-VER-02 / FW-SAFE-05).
 * Walks probe by probe: puts ONLY the active probe in `TEST` mode (10:00 auto-expiry) so all other probes
 * stay armed, confirms each dip live over SSE, logs `safety_test`, and always sends `test_mode { action: "stop" }`
 * on close, finish, or unmount.
 */
export function MonthlyTestSheet({
  probes,
  initialIndex = 0,
  onClose,
}: {
  probes: SafetyProbeView[];
  initialIndex?: number;
  onClose: () => void;
}) {
  const settings = useSettings().data;
  const testMode = useSafetyTestMode();
  const recordTest = useRecordSafetyTest();
  const simTrigger = useSimSafetyTrigger();
  const toast = useToast();

  const [idx, setIdx] = useState(initialIndex);
  const [untilIso, setUntilIso] = useState<string | null>(null);
  const [triggeredAt, setTriggeredAt] = useState<number | null>(null);
  const [savedForIdx, setSavedForIdx] = useState<Record<number, "passed" | "failed">>({});
  const [startError, setStartError] = useState<string | null>(null);
  const recordedIdxRef = useRef<Set<number>>(new Set());

  const probe = probes[idx];
  const nowMs = useNowMs(Boolean(untilIso));

  // Keep a ref to stop active test mode cleanly on unmount without stale closures.
  const activeNodeRef = useRef<string | null>(null);
  const stopMutateRef = useRef(testMode.mutate);
  stopMutateRef.current = testMode.mutate;
  const recordMutateRef = useRef(recordTest.mutate);
  recordMutateRef.current = recordTest.mutate;

  const stopActive = useCallback((nodeId: string | null) => {
    if (!nodeId) return;
    activeNodeRef.current = null;
    stopMutateRef.current({ nodeId, body: { action: "stop" } });
  }, []);

  const probeNodeId = probe?.node_id ?? null;
  const probeEntityId = probe?.entity_id ?? null;

  // Activate test_mode whenever the active probe changes.
  useEffect(() => {
    if (!probeNodeId || !probeEntityId) return;
    setTriggeredAt(null);
    setStartError(null);
    setUntilIso(null);
    if (activeNodeRef.current && activeNodeRef.current !== probeNodeId) {
      stopActive(activeNodeRef.current);
    }
    let cancelled = false;
    activeNodeRef.current = probeNodeId;
    stopMutateRef.current(
      { nodeId: probeNodeId, body: { action: "start", entity: probeEntityId, timeout_s: 600 } },
      {
        onSuccess: (res) => {
          if (cancelled) return;
          const data = (res as { data?: { until?: number } })?.data;
          const until =
            typeof data?.until === "number"
              ? new Date(data.until * 1000).toISOString()
              : new Date(Date.now() + 600_000).toISOString();
          setUntilIso(until);
        },
        onError: (err) => {
          if (cancelled) return;
          setStartError(errorText(err));
        },
      },
    );
    return () => {
      cancelled = true;
    };
  }, [probeNodeId, probeEntityId, stopActive]);

  // Always stop test_mode when sheet unmounts.
  useEffect(() => {
    return () => {
      if (activeNodeRef.current) stopActive(activeNodeRef.current);
    };
  }, [stopActive]);

  // Listen for live SSE dip confirmation (`sensor_test_trigger`).
  useEffect(() => {
    if (!probe) return;
    return subscribeLive((e) => {
      if (e.type !== "sensor_test_trigger") return;
      if (e.node_id !== probe.node_id || e.entity_id !== probe.entity_id) return;
      if (e.result === "ok") {
        setTriggeredAt(e.t);
        if (!recordedIdxRef.current.has(idx)) {
          recordedIdxRef.current.add(idx);
          recordMutateRef.current(
            { node_id: probe.node_id, entity_id: probe.entity_id, result: "passed" },
            {
              onSuccess: () => setSavedForIdx((prev) => ({ ...prev, [idx]: "passed" })),
              onError: (err) => {
                recordedIdxRef.current.delete(idx);
                toast.show(errorText(err));
              },
            },
          );
        }
      }
    });
  }, [probe, idx, toast]);

  if (!probe) return null;

  const isLast = idx >= probes.length - 1;
  const triggered = triggeredAt !== null || savedForIdx[idx] === "passed";

  const handleClose = () => {
    stopActive(activeNodeRef.current);
    onClose();
  };

  const advance = () => {
    if (isLast) {
      handleClose();
      return;
    }
    setIdx((i) => i + 1);
  };

  const markFailed = () => {
    recordTest.mutate(
      {
        node_id: probe.node_id,
        entity_id: probe.entity_id,
        result: "failed",
        note: "Marked failed during monthly test",
      },
      {
        onSuccess: () => {
          setSavedForIdx((prev) => ({ ...prev, [idx]: "failed" }));
          toast.show(`${probe.label} marked failed`);
          advance();
        },
        onError: (err) => toast.show(errorText(err)),
      },
    );
  };

  const triggerTime = triggeredAt
    ? new Date(triggeredAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : null;

  const sub = [probe.rack_name, probe.node_name ?? probe.node_id].filter(Boolean).join(" · ");

  return (
    <Sheet
      open
      title={S.testTitle}
      sub={sub}
      closeLabel={S.testEnd}
      onClose={handleClose}
      footer={
        <div className="sheet-buttons">
          <button type="button" className="button-soft" onClick={triggered ? handleClose : advance}>
            {triggered ? S.testEnd : S.testSkip}
          </button>
          <button type="button" className="button-main" disabled={!triggered} onClick={advance}>
            {isLast ? S.testFinish : S.testNext}
          </button>
        </div>
      }
    >
      <div className="stack">
        <div className="safety-test-head">
          <span className="step-of">
            Probe {idx + 1} of {probes.length} · {probe.label}
          </span>
          {untilIso && (
            <span className="safety-pill tabular" data-tone="warn">
              {formatCountdown(untilIso, nowMs)} left
            </span>
          )}
        </div>
        <div className="wizard-dots safety-wizard-dots" aria-hidden="true">
          {probes.map((p, i) => (
            <span
              key={`${p.node_id}:${p.entity_id}`}
              className={`wizard-dot${savedForIdx[i] === "passed" ? " done" : i === idx ? " active" : ""}`}
            />
          ))}
        </div>

        <div className="safety-notice" data-tone="warn">
          {S.testOnlyThisNotice}
        </div>

        {startError && (
          <p role="alert" className="form-error">
            {startError}
          </p>
        )}

        <div className="safety-test-readout" data-triggered={triggered ? "true" : undefined}>
          <div className="safety-test-ring">
            <Icon name={triggered ? "check" : "water"} size={22} />
          </div>
          <div className="safety-test-big">{triggered ? S.testTriggered(probe.label) : S.testWaiting(probe.label)}</div>
          <p className="muted small">
            {triggered
              ? `${triggerTime ? `Confirmed at ${triggerTime}. ` : ""}${S.testTriggeredHint}`
              : S.testWaitingHint}
          </p>
          {!triggered && probe.simulated && settings?.developer_mode && (
            <button
              type="button"
              className="button-soft safety-btn-sm"
              disabled={simTrigger.isPending}
              onClick={() =>
                simTrigger.mutate(
                  { nodeId: probe.node_id, body: { action: "wet", entity: probe.entity_id } },
                  { onError: (err) => toast.show(errorText(err)) },
                )
              }
            >
              {S.testSimulateDip}
            </button>
          )}
        </div>

        {!triggered && (
          <div className="safety-test-fail">
            <span className="muted small">Probe didn't respond?</span>
            <button
              type="button"
              className="link-button safety-test-fail-btn"
              disabled={recordTest.isPending}
              onClick={markFailed}
            >
              {S.testMarkFailed}
            </button>
          </div>
        )}

        {triggered && !isLast && (
          <div className="safety-notice">
            Logged to safety test history. Next: <strong>{probes[idx + 1]?.label}</strong>.
          </div>
        )}
      </div>
    </Sheet>
  );
}
