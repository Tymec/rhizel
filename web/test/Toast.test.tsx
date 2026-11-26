import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "../src/components/Toast";

function Show({ undo, action }: { undo?: () => void; action?: { label: string; run: () => void } }) {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast.show("Logged", undo, action)}>
      Show
    </button>
  );
}

const open = async (undo?: () => void, action?: { label: string; run: () => void }) => {
  render(
    <ToastProvider>
      <Show undo={undo} action={action} />
    </ToastProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Show" }));
};

describe("Toast action", () => {
  it("shows Undo then the action, and the action runs once and closes the toast", async () => {
    const undo = vi.fn();
    const run = vi.fn();
    await open(undo, { label: "What you used", run });
    const buttons = screen.getAllByRole("button").filter((b) => b.closest(".toast"));
    expect(buttons.map((b) => b.textContent)).toEqual(["Undo", "What you used"]);
    await userEvent.click(screen.getByRole("button", { name: "What you used" }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(undo).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "What you used" })).toBeNull();
  });

  it("Undo still works beside an action", async () => {
    const undo = vi.fn();
    const run = vi.fn();
    await open(undo, { label: "What you used", run });
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "What you used" })).toBeNull();
  });

  it("shows an action without an Undo", async () => {
    const run = vi.fn();
    await open(undefined, { label: "What you used", run });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "What you used" }));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("with an action the text wraps instead of being cut off", async () => {
    await open(vi.fn(), { label: "What you used", run: vi.fn() });
    const text = screen.getByText("Logged");
    expect(text).not.toHaveClass("ellipsis");
    expect(text.closest(".toast")).toHaveClass("toast-two");
    // Both buttons share one row under the text, Undo first.
    const row = screen.getByRole("button", { name: "Undo" }).parentElement!;
    expect(row).toHaveClass("toast-actions");
    expect([...row.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Undo", "What you used"]);
  });

  it("an Undo-only toast keeps its one line", async () => {
    await open(vi.fn());
    const text = screen.getByText("Logged");
    expect(text).toHaveClass("ellipsis");
    expect(text.closest(".toast")).not.toHaveClass("toast-two");
    expect(screen.getByRole("button", { name: "Undo" }).parentElement).toHaveClass("toast");
  });
});
