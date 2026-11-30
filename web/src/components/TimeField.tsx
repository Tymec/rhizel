import { useEffect, useRef, useState } from "react";
import { useWide } from "../useWide";
import { Icon } from "./icons";
import { Sheet } from "./Sheet";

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
  // Put the value in the middle: at once on open, smoothly when a tap on a row changes it.
  useEffect(() => {
    const el = box.current;
    if (el && Math.round(el.scrollTop / ROW) !== value)
      el.scrollTo?.({ top: value * ROW, behavior: first.current ? "instant" : "smooth" });
    first.current = false;
  }, [value]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <div
      ref={box}
      className="wheel-col"
      role="listbox"
      aria-label={label}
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
          type="button"
          role="option"
          aria-selected={n === value}
          className={n === value ? "wheel-row on" : "wheel-row"}
          onClick={() => onChange(n)}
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

/** On a computer: hours and minutes typed (or stepped with the arrow keys), saved when the field is left. */
function TimeTyped({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }) {
  const [h, m] = value.split(":").map(Number) as [number, number];
  const [hour, setHour] = useState(two(h));
  const [minute, setMinute] = useState(two(m));
  useEffect(() => {
    setHour(two(h));
    setMinute(two(m));
  }, [h, m]);
  const commit = () => {
    const nh = Math.min(23, Math.max(0, Number.parseInt(hour, 10) || 0));
    const nm = Math.min(59, Math.max(0, Number.parseInt(minute, 10) || 0));
    setHour(two(nh));
    setMinute(two(nm));
    if (nh !== h || nm !== m) onSave(`${two(nh)}:${two(nm)}`);
  };
  const field = (name: string, v: string, set: (s: string) => void, max: number) => (
    <input
      type="text"
      inputMode="numeric"
      className="time-part"
      aria-label={`${label}, ${name}`}
      value={v}
      maxLength={2}
      onChange={(e) => set(e.target.value.replace(/\D/g, ""))}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const n = ((Number.parseInt(v, 10) || 0) + (e.key === "ArrowUp" ? 1 : -1) + max + 1) % (max + 1);
          set(two(n));
        }
      }}
    />
  );
  return (
    <span className="time-typed" role="group" aria-label={label}>
      <Icon name="clock" size={16} />
      {field("hour", hour, setHour, 23)}
      <b aria-hidden="true">:</b>
      {field("minute", minute, setMinute, 59)}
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
            <Wheel label="Hour" count={24} value={hour} onChange={setHour} />
            <span className="wheels-colon" aria-hidden="true">
              :
            </span>
            <Wheel label="Minute" count={60} value={minute} onChange={setMinute} />
            <div className="wheels-band" aria-hidden="true" />
          </div>
        </Sheet>
      )}
    </>
  );
}
