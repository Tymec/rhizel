/** An on/off switch (role="switch"); the label names what it turns on. */
/** `autoFocus` marks it as the sheet's first focus (data-autofocus), so opening an item doesn't pop the keyboard. */
export function Switch({
  label,
  on,
  onChange,
  disabled,
  autoFocus,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className="switch"
      disabled={disabled}
      data-autofocus={autoFocus || undefined}
      onClick={() => onChange(!on)}
    >
      <span className="switch-knob" />
    </button>
  );
}
