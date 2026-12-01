import { useEffect, useId, useRef, useState } from "react";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { Icon } from "./icons";
import { Sheet } from "./Sheet";
import { clampInt, typedNumberHandlers } from "./typedNumber";

const ROW = 40;
const two = (n: number) => String(n).padStart(2, "0");

/** One scrolling column of numbers that snaps to a row; the row in the middle is the value. */
function Wheel({
  label,
  count,
  value,
  onChange,
}: {
  label: string;
  count: number;
  value: number;
  onChange: (n: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(0);
  const first = useRef(true);
  const listId = useId();
  // Put the value in the middle: at once on open, smoothly when a tap on a row changes it.
  useEffect(() => {
    const el = box.current;
    if (el && Math.round(el.scrollTop / ROW) !== value)
      el.scrollTo?.({ top: value * ROW, behavior: first.current ? "instant" : "smooth" });
    first.current = false;
  }, [value]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const next =
      e.key === "ArrowDown"
        ? Math.min(count - 1, value + 1)
        : e.key === "ArrowUp"
          ? Math.max(0, value - 1)
          : e.key === "PageDown"
            ? Math.min(count - 1, value + 5)
            : e.key === "PageUp"
              ? Math.max(0, value - 5)
              : e.key === "Home"
                ? 0
                : e.key === "End"
                  ? count - 1
                  : null;
    if (next === null) return;
    e.preventDefault();
    if (next !== value) onChange(next);
  };
  return (
    <div
      ref={box}
      className="wheel-col"
      role="listbox"
      tabIndex={0}
      aria-label={label}
      aria-activedescendant={`${listId}-${value}`}
      onKeyDown={onKeyDown}
      onScroll={(e) => {
        const top = e.currentTarget.scrollTop;
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          const n = Math.min(count - 1, Math.max(0, Math.round(top / ROW)));
          if (n !== value) onChange(n);
        }, 80);
      }}
    >
      {Array.from({ length: count }, (_, n) => (
        <button
          key={n}
          id={`${listId}-${n}`}
          type="button"
          role="option"
          tabIndex={-1}
          aria-selected={n === value}
          className={n === value ? "wheel-row on" : "wheel-row"}
          onClick={() => {
            onChange(n);
            box.current?.focus();
          }}
        >
          {two(n)}
        </button>
      ))}
    </div>
  );
}

/**
 * "08:00" picked with two wheels (hours, minutes) in a sheet; the browser's time input follows the OS language.
 * Tapping a row or scrolling only moves the wheels: Done saves, anything else cancels.
 */
export function TimeField(props: { label: string; value: string; onSave: (v: string) => void }) {
  return useWide() ? <TimeTyped {...props} /> : <TimeWheels {...props} />;
}

/** On a computer: hours and minutes typed (or stepped with the arrow keys), saved when the field group is left. */
function TimeTyped({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }) {
  const [h, m] = value.split(":").map(Number) as [number, number];
  const [hour, setHour] = useState(two(h));
  const [minute, setMinute] = useState(two(m));
  const groupRef = useRef<HTMLSpanElement>(null);
  const hourRef = useRef<HTMLInputElement>(null);
  const minuteRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== hourRef.current) setHour(two(h));
  }, [h]);
  useEffect(() => {
    if (document.activeElement !== minuteRef.current) setMinute(two(m));
  }, [m]);
  const commit = (e: React.FocusEvent<HTMLInputElement>) => {
    const nh = clampInt(hour, h, 0, 23);
    const nm = clampInt(minute, m, 0, 59);
    if (e.currentTarget === hourRef.current) setHour(two(nh));
    else setMinute(two(nm));
    if (groupRef.current?.contains(e.relatedTarget as Node | null)) return;
    setHour(two(nh));
    setMinute(two(nm));
    if (nh !== h || nm !== m) onSave(`${two(nh)}:${two(nm)}`);
  };
  const field = (
    ref: React.RefObject<HTMLInputElement>,
    ariaLabel: string,
    v: string,
    fallback: number,
    set: (s: string) => void,
    max: number,
  ) => (
    <input
      ref={ref}
      type="text"
      inputMode="numeric"
      className="time-part"
      aria-label={ariaLabel}
      value={v}
      maxLength={2}
      {...typedNumberHandlers({
        value: v,
        fallback,
        min: 0,
        max,
        wrap: true,
        format: two,
        onText: set,
        onCommit: commit,
      })}
    />
  );
  return (
    <span ref={groupRef} className="time-typed" role="group" aria-label={label}>
      <Icon name="clock" size={16} />
      {field(hourRef, strings.fields.hourPart(label), hour, h, setHour, 23)}
      <b aria-hidden="true">:</b>
      {field(minuteRef, strings.fields.minutePart(label), minute, m, setMinute, 59)}
    </span>
  );
}

function TimeWheels({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [h, m] = value.split(":").map(Number) as [number, number];
  const [hour, setHour] = useState(h);
  const [minute, setMinute] = useState(m);
  const show = () => {
    setHour(h);
    setMinute(m);
    setOpen(true);
  };
  const picked = `${two(hour)}:${two(minute)}`;
  return (
    <>
      <button type="button" className="time-input time-button" aria-label={label} onClick={show}>
        <Icon name="clock" size={16} />
        {value}
      </button>
      {open && (
        <Sheet
          open
          title={label}
          sub={picked}
          onClose={() => setOpen(false)}
          onDone={() => {
            if (picked !== value) onSave(picked);
            setOpen(false);
          }}
        >
          <div className="wheels">
            <Wheel label={strings.fields.hour} count={24} value={hour} onChange={setHour} />
            <span className="wheels-colon" aria-hidden="true">
              :
            </span>
            <Wheel label={strings.fields.minute} count={60} value={minute} onChange={setMinute} />
            <div className="wheels-band" aria-hidden="true" />
          </div>
        </Sheet>
      )}
    </>
  );
}
