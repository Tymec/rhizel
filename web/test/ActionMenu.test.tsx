import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { ActionMenu } from "../src/components/ActionMenu";
import { renderAt } from "./render";

function Harness({ log }: { log: string[] }) {
  const [open, setOpen] = useState(true);
  return (
    <ActionMenu
      open={open}
      title="Add to this room"
      sub="Grow room"
      onClose={() => {
        log.push("close");
        setOpen(false);
      }}
      items={[
        { key: "a", label: "Area", sub: "A shelf, a windowsill…", onSelect: () => log.push("area") },
        { key: "s", label: "System", to: "/systems/new?location_id=1" },
        { key: "d", label: "Drop", danger: true, onSelect: () => log.push("drop") },
      ]}
    />
  );
}

describe("ActionMenu", () => {
  it("shows its title and items, and an item closes the menu before it runs", async () => {
    const log: string[] = [];
    renderAt(<Harness log={log} />, { path: "/", url: "/" });
    expect(screen.getByRole("dialog", { name: "Add to this room" })).toBeInTheDocument();
    expect(screen.getByText("A shelf, a windowsill…")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Area/ }));
    expect(log).toEqual(["close", "area"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("an item with a destination is a link", () => {
    renderAt(<Harness log={[]} />, { path: "/", url: "/" });
    expect(screen.getByRole("link", { name: /System/ })).toHaveAttribute("href", "/systems/new?location_id=1");
  });

  it("Escape closes without choosing", async () => {
    const log: string[] = [];
    renderAt(<Harness log={log} />, { path: "/", url: "/" });
    await userEvent.keyboard("{Escape}");
    expect(log).toEqual(["close"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
