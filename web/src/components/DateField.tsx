import { addDays, todayIn } from "@rhizel/shared";
import { useId, useState } from "react";
import { strings } from "../strings";
import { Icon } from "./icons";
import { Sheet } from "./Sheet";

const T = strings.dates;

/** Noon, so date parts never trip over a DST change. */
const parse = (v: string): Date => {
  const [y, m, d] = v.split("-").map(Number);
  return new Date(y!, m! - 1, d!, 12);
};
/** Monday = 0. */
const weekday = (d: Date) => (d.getDay() + 6) % 7;

/** Field text: "Today" / "Yesterday" with "Mon 23 Nov" beside it, older days as "21 Nov 2026" with "Sat". */
export function describeDay(v: string, today: string): { main: string; side: string } {
  const d = parse(v);
  const short = `${T.weekdaysShort[weekday(d)]} ${d.getDate()} ${T.monthsShort[d.getMonth()]}`;
  if (v === today) return { main: T.today, side: short };
  if (v === addDays(today, -1)) return { main: T.yesterday, side: short };
  return {
    main: `${d.getDate()} ${T.monthsShort[d.getMonth()]} ${d.getFullYear()}`,
    side: T.weekdaysShort[weekday(d)]!,
  };
}

/** Screen-reader name for a day: "Today, Mon 23 Nov" or "Sat 21 Nov 2026". */
const dayLabel = (v: string, today: string) => {
  const { main, side } = describeDay(v, today);
  return main === T.today || main === T.yesterday ? `${main}, ${side}` : `${side} ${main}`;
};

/**
 * A past-or-today date, picked in a sheet (UI: the date picker mockup). The browser's date input follows the
 * OS language, so this is our own. Value is "YYYY-MM-DD" in the phone's zone; later days can't be picked.
 * With `future` it's the other way round: today or later.
 */
export function DateField({
  label,
  value,
  onChange,
  hint,
  today: todayProp,
  future = false,
}: {
  future?: boolean;
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  /** For tests; defaults to the phone's today. */
  today?: string;
}) {
  const today = todayProp ?? todayIn();
  const [open, setOpen] = useState(false);
  const labelId = useId();
  const shown = describeDay(value, today);
  return (
    <div className="field">
      <label htmlFor={labelId}>{label}</label>
      <button
        id={labelId}
        type="button"
        className="date-button"
        aria-describedby={`${labelId}-v`}
        onClick={() => setOpen(true)}
      >
        <Icon name="calendar" size={18} />
        <span id={`${labelId}-v`} className="date-main">
          {shown.main}
        </span>
        <span className="muted">{shown.side}</span>
      </button>
      {hint && <small className="muted">{hint}</small>}
      {open && (
        <DateSheet
          title={label}
          value={value}
          today={today}
          future={future}
          onClose={() => setOpen(false)}
          onPick={(v) => {
            onChange(v);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

function DateSheet({
  title,
  value,
  today,
  onPick,
  onClose,
  future,
}: {
  future: boolean;
  title: string;
  value: string;
  today: string;
  onPick: (v: string) => void;
  onClose: () => void;
}) {
  // Tapping a day only marks it; Done applies it.
  const [picked, setPicked] = useState(value);
  const start = parse((future ? value < today : value > today) ? today : value);
  const [month, setMonth] = useState({ y: start.getFullYear(), m: start.getMonth() });
  const now = parse(today);
  const thisMonth = month.y === now.getFullYear() && month.m === now.getMonth();
  const shift = (by: number) =>
    setMonth(({ y, m }) => {
      const d = new Date(y, m + by, 1, 12);
      return { y: d.getFullYear(), m: d.getMonth() };
    });

  const first = new Date(month.y, month.m, 1, 12);
  const blanks = weekday(first);
  const days = new Date(month.y, month.m + 1, 0, 12).getDate();
  const chips: [string, string][] = future
    ? [
        [T.tomorrow, addDays(today, 1)],
        [T.inWeek, addDays(today, 7)],
        [T.inTwoWeeks, addDays(today, 14)],
      ]
    : [
        [T.today, today],
        [T.yesterday, addDays(today, -1)],
        [T.weekAgo, addDays(today, -7)],
      ];

  return (
    <Sheet
      open
      title={title}
      sub={dayLabel(picked, today).replace(", ", " · ")}
      onClose={onClose}
      onDone={() => onPick(picked)}
    >
      <div className="date-sheet">
        <div className="date-chips">
          {chips.map(([text, v]) => (
            <button
              key={text}
              type="button"
              className="chip-button"
              aria-pressed={picked === v}
              onClick={() => setPicked(v)}
            >
              {text}
            </button>
          ))}
        </div>
        <div className="date-nav">
          <button
            type="button"
            className="icon-button"
            aria-label={T.prevMonth}
            disabled={future && thisMonth}
            onClick={() => shift(-1)}
          >
            <Icon name="back" size={20} />
          </button>
          <b aria-live="polite">
            {T.months[month.m]} {month.y}
          </b>
          <button
            type="button"
            className="icon-button"
            aria-label={T.nextMonth}
            disabled={!future && thisMonth}
            onClick={() => shift(1)}
          >
            <Icon name="forward" size={20} />
          </button>
        </div>
        <div className="date-grid" role="group" aria-label={`${T.months[month.m]} ${month.y}`}>
          {T.weekdaysMin.map((w) => (
            <span key={w} className="date-weekday" aria-hidden="true">
              {w}
            </span>
          ))}
          {Array.from({ length: blanks }, (_, i) => (
            <span key={`b${i}`} />
          ))}
          {Array.from({ length: days }, (_, i) => {
            const v = todayIn(undefined, new Date(month.y, month.m, i + 1, 12));
            const off = future ? v < today : v > today;
            const cls = ["date-day", v === today && "date-today", v === picked && "date-picked"]
              .filter(Boolean)
              .join(" ");
            return (
              <button
                key={v}
                type="button"
                className={cls}
                disabled={off}
                aria-pressed={v === picked}
                aria-label={dayLabel(v, today)}
                onClick={() => setPicked(v)}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
        <p className="muted small date-foot">{future ? T.footFuture : T.foot}</p>
      </div>
    </Sheet>
  );
}
