import {
  type CalibrationView,
  calibrationKind,
  type EntityView,
  type LiveEvent,
  type NodeView,
  PROBE_SLOPE_MIN,
} from "@rhizel/shared";
import { useEffect, useRef, useState } from "react";
import { subscribeLive } from "../../api/liveEvents";
import { useCalibrateNode } from "../../api/nodeQueries";
import { strings } from "../../strings";
import { Badge } from "../kit";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { nodeName, sensorName } from "./nodeWords";

type CalSample = Extract<LiveEvent, { type: "calibration_sample" }>;

const PH_PRESETS = [4.01, 6.86, 7.0, 9.18, 10.01] as const;
const EC_PRESETS = [1.413, 2.764, 12.88] as const;
const MOISTURE_PRESETS = ["dry", "wet"] as const;

function formatRef(kind: "ph" | "ec" | "moisture", ref: number | "dry" | "wet"): string {
  if (kind === "ph" && typeof ref === "number") return ref.toFixed(2);
  if (ref === "dry") return "Dry";
  if (ref === "wet") return "Wet";
  return String(ref);
}

export function CalibrateSheet({ node, entity, onClose }: { node: NodeView; entity: EntityView; onClose: () => void }) {
  const kind = calibrationKind(entity) ?? "moisture";
  const cal = useCalibrateNode(node.id);
  const toast = useToast();

  const [phase, setPhase] = useState<"intro" | "capture" | "done">("intro");
  const [selectedRef, setSelectedRef] = useState<number | "dry" | "wet">(
    kind === "ph" ? 7.0 : kind === "ec" ? 1.413 : "dry",
  );
  const [captured, setCaptured] = useState<(number | "dry" | "wet")[]>([]);
  const [sample, setSample] = useState<CalSample | null>(null);
  const [result, setResult] = useState<CalibrationView | null>(null);
  const activeRef = useRef(false);
  const mutateRef = useRef(cal.mutate);
  mutateRef.current = cal.mutate;

  useEffect(() => {
    if (phase !== "capture") return;
    return subscribeLive((ev) => {
      if (ev.type === "calibration_sample" && ev.node_id === node.id && ev.entity_id === entity.id) {
        setSample(ev);
      }
    });
  }, [phase, node.id, entity.id]);

  useEffect(() => {
    return () => {
      if (activeRef.current) {
        activeRef.current = false;
        mutateRef.current({ entity_id: entity.id, step: "cancel" });
      }
    };
  }, [entity.id]);

  // Ensure node exits calibration mode if the sheet is dismissed mid-session.
  const handleClose = () => {
    if (activeRef.current) {
      activeRef.current = false;
      cal.mutate({ entity_id: entity.id, step: "cancel" });
    }
    onClose();
  };

  const start = async () => {
    await cal.mutateAsync({ entity_id: entity.id, step: "start" });
    activeRef.current = true;
    setPhase("capture");
  };

  const capture = async () => {
    const req =
      kind === "ph"
        ? { entity_id: entity.id, step: "capture" as const, buffer: Number(selectedRef) }
        : kind === "ec"
          ? { entity_id: entity.id, step: "capture" as const, standard_ms: Number(selectedRef) }
          : { entity_id: entity.id, step: "capture" as const, point: selectedRef as "dry" | "wet" };
    await cal.mutateAsync(req);
    setCaptured((prev) => (prev.includes(selectedRef) ? prev : [...prev, selectedRef]));
    // Advance suggestion to next uncaptured preset for convenience.
    if (kind === "ph" && selectedRef === 7.0) setSelectedRef(4.01);
    else if (kind === "moisture" && selectedRef === "dry") setSelectedRef("wet");
  };

  const commit = async () => {
    const res = await cal.mutateAsync({ entity_id: entity.id, step: "commit" });
    activeRef.current = false;
    setResult(res.calibration ?? null);
    setPhase("done");
    toast.show(`${sensorName(entity)} calibrated`);
  };

  const canCommit =
    kind === "ph"
      ? captured.length >= 2
      : kind === "ec"
        ? captured.length >= 1
        : captured.includes("dry") && captured.includes("wet");

  const footer =
    phase === "intro" ? (
      <button
        type="button"
        className="button-main"
        disabled={cal.isPending || node.liveness !== "online"}
        onClick={() => void start().catch((err) => toast.show(errorText(err)))}
      >
        Start calibration
      </button>
    ) : phase === "capture" ? (
      <div className="sheet-buttons">
        <button type="button" className="button-soft" onClick={handleClose}>
          Cancel
        </button>
        <button
          type="button"
          className="button-main"
          disabled={!canCommit || cal.isPending}
          onClick={() => void commit().catch((err) => toast.show(errorText(err)))}
        >
          Save to node
        </button>
      </div>
    ) : (
      <button type="button" className="button-main" onClick={onClose}>
        Done
      </button>
    );

  const stepNum = phase === "intro" ? 1 : phase === "capture" ? 2 : 3;

  return (
    <Sheet
      open
      title={`Calibrate ${sensorName(entity)}`}
      sub={nodeName(node)}
      closeLabel={phase === "done" ? strings.actions.close : undefined}
      onClose={handleClose}
      footer={footer}
    >
      <div className="stack">
        <div className="wizard-dots node-wizard-dots" aria-hidden="true">
          {[1, 2, 3].map((n) => (
            <span
              key={n}
              className={n < stepNum ? "wizard-dot done" : n === stepNum ? "wizard-dot active" : "wizard-dot"}
            />
          ))}
        </div>
        {phase === "intro" && (
          <div className="stack">
            <p className="muted node-sheet-intro">
              {kind === "ph"
                ? "Rinse the pH probe in distilled water and prepare at least 2 buffer solutions (e.g. pH 7.00 and 4.01)."
                : kind === "ec"
                  ? "Rinse the EC probe and prepare a standard conductivity solution (e.g. 1.413 mS/cm)."
                  : "Prepare the soil moisture sensor in open air (dry) and submerged in water (wet)."}
            </p>
            {node.liveness !== "online" && (
              <p role="alert" className="notice-warn small">
                Node must be online to calibrate. Wake battery nodes by holding the button 3 s or plugging in USB.
              </p>
            )}
          </div>
        )}

        {phase === "capture" && (
          <div className="stack">
            <div className="kit-card cal-live-card">
              <div className="cal-live-val tabular">
                {sample
                  ? `${sample.val !== null ? sample.val.toFixed(kind === "ec" ? 3 : 2) : "—"} · ${sample.raw.toFixed(1)}${kind === "ph" ? " mV" : ""}`
                  : "Waiting for probe…"}
              </div>
              <div className="cal-live-meta small muted tabular">
                {sample ? (
                  <>
                    <span>
                      {sample.stable
                        ? `Stable · σ ${sample.sigma.toFixed(2)}`
                        : `Stabilising ${sample.stable_s ?? 0}/10 s · σ ${sample.sigma.toFixed(2)}`}
                    </span>
                    {sample.temp_c !== null && <span> · {sample.temp_c.toFixed(1)} °C</span>}
                  </>
                ) : (
                  <span>Listening for live probe samples…</span>
                )}
              </div>
              <div className="cal-bar" aria-hidden="true">
                <div
                  className="cal-bar-fill"
                  data-stable={sample?.stable ? "true" : "false"}
                  style={{
                    width: `${sample ? (sample.stable ? 100 : Math.min(95, (sample.stable_s ?? 1) * 10)) : 8}%`,
                  }}
                />
              </div>
            </div>

            <div className="stack-tight">
              <span className="field-label">
                {kind === "ph" ? "Buffer solution (pH)" : kind === "ec" ? "Standard (mS/cm)" : "Reference point"}
              </span>
              <div className="chip-row">
                {(kind === "ph" ? PH_PRESETS : kind === "ec" ? EC_PRESETS : MOISTURE_PRESETS).map((p) => {
                  const done = captured.includes(p);
                  return (
                    <button
                      key={String(p)}
                      type="button"
                      className="chip-button"
                      aria-pressed={selectedRef === p}
                      onClick={() => setSelectedRef(p)}
                    >
                      {done ? "✓ " : ""}
                      {formatRef(kind, p)}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              className="button-outline cal-capture-btn"
              disabled={cal.isPending}
              onClick={() => void capture().catch((err) => toast.show(errorText(err)))}
            >
              {cal.isPending ? "Capturing…" : `Capture ${formatRef(kind, selectedRef)}`}
            </button>

            {captured.length > 0 && (
              <div role="group" className="chip-row" aria-label="Captured points">
                {captured.map((pt) => (
                  <Badge key={String(pt)} tone="ok">
                    ✓ {formatRef(kind, pt)}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        )}

        {phase === "done" && (
          <div className="stack">
            <div className="kit-card cal-live-card">
              <p className="kit-row-title">Calibration saved to node</p>
              {result?.slope_pct !== null && result?.slope_pct !== undefined && (
                <p className="tabular">
                  Slope: <b>{result.slope_pct.toFixed(1)} %</b>
                  {result.offset_mv !== null && result.offset_mv !== undefined && (
                    <span className="muted"> · Offset {result.offset_mv.toFixed(1)} mV</span>
                  )}
                </p>
              )}
              {result?.k_factor !== null && result?.k_factor !== undefined && (
                <p className="tabular">
                  K factor: <b>{result.k_factor.toFixed(3)}</b>
                </p>
              )}
              {result?.slope_pct !== null && result?.slope_pct !== undefined && result.slope_pct < PROBE_SLOPE_MIN && (
                <p className="notice-warn small">
                  Probe slope is below {PROBE_SLOPE_MIN} %. Clean or replace the pH probe soon.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
