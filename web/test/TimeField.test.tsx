import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DaysField, MiniStepper } from "../src/components/MiniStepper";
import { TimeField } from "../src/components/TimeField";
import { setWide } from "./media";

afterEach(() => {
  setWide(false);
});

describe("TimeField (phone wheels)", () => {
  it("opens wheel sheet, keeps options non-tabbable, navigates with arrows, and saves on Done", async () => {
    const onSave = vi.fn();
    render(<TimeField label="Digest time" value="08:15" onSave={onSave} />);

    await userEvent.click(screen.getByRole("button", { name: "Digest time" }));
    const dialog = screen.getByRole("dialog", { name: "Digest time" });
    const hourBox = within(dialog).getByRole("listbox", { name: "Hour" });
    const minuteBox = within(dialog).getByRole("listbox", { name: "Minute" });

    expect(hourBox).toHaveAttribute("tabindex", "0");
    expect(within(hourBox).getByRole("option", { name: "08" })).toHaveAttribute("tabindex", "-1");
    expect(within(hourBox).getByRole("option", { name: "08" })).toHaveAttribute("aria-selected", "true");
    expect(hourBox).toHaveAttribute("aria-activedescendant", within(hourBox).getByRole("option", { name: "08" }).id);

    hourBox.focus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(within(hourBox).getByRole("option", { name: "10" })).toHaveAttribute("aria-selected", "true");

    minuteBox.focus();
    await userEvent.keyboard("{Home}");
    expect(within(minuteBox).getByRole("option", { name: "00" })).toHaveAttribute("aria-selected", "true");

    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(onSave).toHaveBeenCalledWith("10:00");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancels without saving on Escape", async () => {
    const onSave = vi.fn();
    render(<TimeField label="Digest time" value="08:15" onSave={onSave} />);

    await userEvent.click(screen.getByRole("button", { name: "Digest time" }));
    const hourBox = screen.getByRole("listbox", { name: "Hour" });
    await userEvent.click(within(hourBox).getByRole("option", { name: "14" }));
    await userEvent.keyboard("{Escape}");

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("TimeField (desktop typed)", () => {
  it("commits clamped values on blur and wraps with arrow keys", async () => {
    setWide(true);
    const onSave = vi.fn();
    render(<TimeField label="Quiet from" value="23:00" onSave={onSave} />);

    const hourInput = screen.getByRole("textbox", { name: "Quiet from, hour" });
    const minuteInput = screen.getByRole("textbox", { name: "Quiet from, minute" });

    hourInput.focus();
    await userEvent.keyboard("{ArrowUp}");
    expect(hourInput).toHaveValue("00");
    fireEvent.blur(hourInput);
    expect(onSave).toHaveBeenCalledWith("00:00");

    onSave.mockClear();
    await userEvent.clear(minuteInput);
    await userEvent.type(minuteInput, "99");
    await userEvent.keyboard("{Enter}");
    expect(minuteInput).toHaveValue("59");
    expect(onSave).toHaveBeenCalledWith("00:59");
  });

  it("does not fire onSave mid-entry when tabbing from hour to minute, and restores previous part if emptied", async () => {
    setWide(true);
    const onSave = vi.fn();
    render(<TimeField label="Digest" value="08:30" onSave={onSave} />);

    const hourInput = screen.getByRole("textbox", { name: "Digest, hour" });
    const minuteInput = screen.getByRole("textbox", { name: "Digest, minute" });

    await userEvent.clear(hourInput);
    await userEvent.type(hourInput, "09");
    await userEvent.tab();
    expect(minuteInput).toHaveFocus();
    expect(onSave).not.toHaveBeenCalled();

    await userEvent.clear(minuteInput);
    await userEvent.keyboard("{Enter}");
    expect(minuteInput).toHaveValue("30");
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith("09:30");
  });
});

describe("MiniStepper and DaysField", () => {
  function DaysHarness({ initial }: { initial: number }) {
    const [val, setVal] = useState(initial);
    return <DaysField label="Late after" value={val} min={1} max={14} format={(v) => `${v} days`} onChange={setVal} />;
  }

  it("steps and clamps with MiniStepper on phone", async () => {
    const onChange = vi.fn();
    render(<MiniStepper label="Keep" value={1} min={1} max={3} format={(v) => `${v}`} onChange={onChange} />);

    expect(screen.getByRole("button", { name: "Less Keep" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "More Keep" }));
    expect(onChange).toHaveBeenCalledWith(2);
  });

  it("types, clamps, steps with arrows, and commits once on blur/Enter on desktop", async () => {
    setWide(true);
    render(<DaysHarness initial={3} />);

    const input = screen.getByRole("textbox", { name: "Late after" });
    expect(screen.getByText("days")).toBeInTheDocument();

    await userEvent.clear(input);
    await userEvent.type(input, "1");
    fireEvent.blur(input);
    expect(input).toHaveValue("1");
    expect(screen.getByText("day")).toBeInTheDocument();

    input.focus();
    await userEvent.keyboard("{ArrowUp}{Enter}");
    expect(input).toHaveValue("2");
    expect(screen.getByText("days")).toBeInTheDocument();

    await userEvent.clear(input);
    await userEvent.type(input, "50");
    fireEvent.blur(input);
    expect(input).toHaveValue("14");
  });
});
