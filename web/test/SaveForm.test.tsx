import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "../src/api/client";
import { SaveForm } from "../src/components/SaveForm";
import { Sheet } from "../src/components/Sheet";
import { strings } from "../src/strings";

const nameField = (v: { name: string }, set: (v: { name: string }) => void) => (
  <input aria-label="Name" value={v.name} onChange={(e) => set({ name: e.target.value })} />
);

describe("SaveForm", () => {
  it("keeps input when the save fails", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockRejectedValue(new ApiRequestError(0, "network", "Failed to fetch"));
    render(<SaveForm initial={{ name: "" }} onSave={onSave} render={nameField} />);
    await user.type(screen.getByLabelText("Name"), "Bucket 1");
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    expect(await screen.findByText(strings.errors.network)).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Bucket 1");
    expect(screen.getByRole("button", { name: strings.actions.tryAgain })).toBeEnabled();
  });

  it("retrying sends the same values and reports success", async () => {
    const user = userEvent.setup();
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new ApiRequestError(0, "network", "x"))
      .mockResolvedValueOnce({ id: "1" });
    const onSaved = vi.fn();
    render(<SaveForm initial={{ name: "" }} onSave={onSave} onSaved={onSaved} render={nameField} />);
    await user.type(screen.getByLabelText("Name"), "Bucket 1");
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await user.click(await screen.findByRole("button", { name: strings.actions.tryAgain }));
    expect(onSave).toHaveBeenLastCalledWith({ name: "Bucket 1" });
    expect(onSaved).toHaveBeenCalledWith({ id: "1" });
    expect(screen.queryByText(strings.errors.network)).not.toBeInTheDocument();
  });

  it("shows the server's message when there is no string for the code", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockRejectedValue(new ApiRequestError(400, "invalid_input", "Grid is 465 × 340 mm"));
    render(<SaveForm initial={{ name: "x" }} onSave={onSave} render={nameField} />);
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    expect(await screen.findByText("Grid is 465 × 340 mm")).toBeVisible();
  });

  it("counts down a lockout and brings the button back when it ends", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onSave = vi
        .fn()
        .mockRejectedValueOnce(new ApiRequestError(429, "rate_limited", "Too many", undefined, 3))
        .mockResolvedValueOnce(undefined);
      render(<SaveForm initial={{ name: "pw" }} onSave={onSave} render={nameField} />);
      await user.click(screen.getByRole("button", { name: strings.actions.save }));
      const [announced, shown] = await screen.findAllByText(strings.login.wait(3));
      expect(announced).not.toHaveAttribute("aria-hidden", "true");
      expect(shown).toHaveAttribute("aria-hidden", "true");
      expect(screen.getByRole("button", { name: strings.actions.tryAgain })).toBeDisabled();
      await vi.advanceTimersByTimeAsync(1000);
      expect(shown).toHaveTextContent(strings.login.wait(2));
      expect(announced).toHaveTextContent(strings.login.wait(3)); // said once, not every second
      await vi.advanceTimersByTimeAsync(2100);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: strings.actions.save })).toBeEnabled();
      expect(screen.getByLabelText("Name")).toHaveValue("pw");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says seconds and minutes plainly", () => {
    expect(strings.login.wait(1)).toBe("Too many wrong tries. Try again in 1 second.");
    expect(strings.login.wait(42)).toBe("Too many wrong tries. Try again in 42 seconds.");
    expect(strings.login.wait(60)).toBe("Too many wrong tries. Try again in 1 minute.");
    expect(strings.login.wait(61)).toBe("Too many wrong tries. Try again in 2 minutes.");
  });

  it("disables submit while saving", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    const onSave = vi.fn(() => new Promise<void>((r) => (finish = r)));
    render(<SaveForm initial={{ name: "x" }} onSave={onSave} render={nameField} />);
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    expect(screen.getByRole("button", { name: strings.actions.saving })).toBeDisabled();
    finish();
    expect(await screen.findByRole("button", { name: strings.actions.save })).toBeEnabled();
  });

  it("in a sheet its Save stands in the foot, and both the button and Enter save", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue({});
    render(
      <Sheet open title="Edit" onClose={() => {}}>
        <SaveForm initial={{ name: "x" }} onSave={onSave} render={nameField} />
      </Sheet>,
    );
    const save = screen.getByRole("button", { name: strings.actions.save });
    expect(save.closest(".sheet-foot")).not.toBeNull();
    await user.click(save);
    expect(onSave).toHaveBeenCalledTimes(1);
    await user.type(screen.getByLabelText("Name"), "y{Enter}");
    expect(onSave).toHaveBeenLastCalledWith({ name: "xy" });
  });
});
