import {
  PORT_KINDS,
  POT_BUTTONS,
  type PortKind,
  type PotButton,
  type PotSettings,
  type PotType,
  portFitsPotType,
} from "@rhizel/shared";
import { strings } from "../../strings";
import { SelectField } from "../fields";
import { MiniStepper } from "../MiniStepper";
import { WakeChips } from "./WakeEvery";

const P = strings.nodes.pot;

/** Rest days: the float must stay down this long before a top up is due (hydroculture; 1 to 14). */
const DAYS_DEFAULT = 2;

/** Trigger chips: At once / After a few days. A trigger that is off shows neither pressed, with a hint. */
export function TriggerChips({
  potType,
  value,
  onChange,
  disabled,
}: {
  potType: PotType;
  value: PotSettings["trigger"];
  onChange: (t: PotSettings["trigger"]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="stack-tight">
      <span className="kit-row-title">{P.trigger(potType)}</span>
      <div className="chip-row" role="group" aria-label={P.trigger(potType)}>
        <button
          type="button"
          className="chip-button"
          aria-pressed={value.mode === "now"}
          disabled={disabled}
          onClick={() => onChange({ mode: "now" })}
        >
          {P.triggerNow}
        </button>
        <button
          type="button"
          className="chip-button"
          aria-pressed={value.mode === "after_days"}
          disabled={disabled}
          onClick={() =>
            onChange({ mode: "after_days", days: value.mode === "after_days" ? value.days : DAYS_DEFAULT })
          }
        >
          {P.triggerAfter}
        </button>
      </div>
      {value.mode === "off" && <small className="muted">{P.triggerOffHint}</small>}
      {value.mode === "after_days" && (
        <div className="node-setting-row">
          <span className="kit-row-title">{P.restDays(potType)}</span>
          <MiniStepper
            label={P.restDays(potType)}
            value={value.days}
            min={1}
            max={14}
            format={P.days}
            disabled={disabled}
            onChange={(days) => onChange({ mode: "after_days", days })}
          />
        </div>
      )}
    </div>
  );
}

/** Button chips that save at once on the node page and just set the value in an editor. */
export function ButtonChips({
  potType,
  value,
  onChange,
  disabled,
}: {
  potType: PotType;
  value: PotButton;
  onChange: (b: PotButton) => void;
  disabled?: boolean;
}) {
  const words = P.buttons(potType === "soil_pot");
  return (
    <div className="stack-tight">
      <span className="kit-row-title">{P.button}</span>
      <div className="chip-row" role="group" aria-label={P.button}>
        {POT_BUTTONS.map((b) => (
          <button
            key={b}
            type="button"
            className="chip-button"
            aria-pressed={value === b}
            disabled={disabled}
            onClick={() => onChange(b)}
          >
            {words[b]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** What a port may carry on this pot type: only kinds that fit it (the server refuses the others). */
export const portChoices = (potType: PotType): PortKind[] => PORT_KINDS.filter((k) => portFitsPotType(k, potType));

/**
 * Ports, trigger, button, wake interval and status light of a pot node, as one controlled block. Templates edit
 * them, setup's "Custom" edits them for one node and the node page uses the chips on their own.
 */
export function PotSettingsFields({
  potType,
  value,
  onChange,
}: {
  potType: PotType;
  value: PotSettings;
  onChange: (next: PotSettings) => void;
}) {
  const choices = portChoices(potType);
  const port = (side: "a" | "b", label: string) => {
    // A sensor sits in one port: the kind the other port already uses is greyed out (not "nothing plugged in").
    const taken = value.ports[side === "a" ? "b" : "a"];
    return (
      <SelectField
        label={label}
        value={value.ports[side]}
        onChange={(k) => onChange({ ...value, ports: { ...value.ports, [side]: k as PortKind } })}
      >
        {choices.map((k) => (
          <option key={k} value={k} disabled={k !== "none" && k === taken}>
            {P.portKinds[k]}
          </option>
        ))}
      </SelectField>
    );
  };
  return (
    <div className="stack">
      {port("a", P.portA)}
      {port("b", P.portB)}
      <TriggerChips potType={potType} value={value.trigger} onChange={(trigger) => onChange({ ...value, trigger })} />
      <ButtonChips potType={potType} value={value.button} onChange={(button) => onChange({ ...value, button })} />
      <div className="stack-tight">
        <span className="kit-row-title">{strings.nodes.wakeEvery}</span>
        <WakeChips
          value={value.report_s}
          onChange={(report_s, done) => {
            onChange({ ...value, report_s });
            done();
          }}
        />
      </div>
      <div className="stack-tight">
        <span className="kit-row-title">{P.statusLight}</span>
        {value.light === null ? (
          <small className="muted">{P.followsGlobal}</small>
        ) : (
          <>
            <small className="muted">{P.ownLight}</small>
            <button type="button" className="button-soft" onClick={() => onChange({ ...value, light: null })}>
              {P.useGlobal}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
