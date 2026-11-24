import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { LidMap } from "../src/components/LidMap";

const grid = (rows: number, cols: number) => ({
  type: "grid" as const,
  rows,
  cols,
  pitch_mm: 125,
  pot_mm: 50,
  margin_mm: 20,
});
const pepper = { id: "p1", name: "Habanero 1", icon: "pepper" as const };

describe("LidMap", () => {
  it("draws the grid with occupants and empty spots", () => {
    const { container } = render(
      <MemoryRouter>
        <LidMap layout={grid(2, 3)} occupants={{ R1C2: [pepper] }} size="full" />
      </MemoryRouter>,
    );
    expect(container.querySelectorAll(".hole")).toHaveLength(6);
    expect(screen.getByRole("link", { name: "Habanero 1 · Row 1 · spot 2" })).toHaveAttribute("href", "/plants/p1");
    expect(screen.getByLabelText("Row 2 · spot 3, empty")).toBeInTheDocument();
    expect(screen.getByText("1 of 6 spots used")).toBeInTheDocument();
  });

  it("rings the current plant", () => {
    render(
      <MemoryRouter>
        <LidMap layout={grid(2, 3)} occupants={{ R1C2: [pepper] }} here="p1" size="full" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: /Habanero 1/ })).toHaveClass("hole-here");
  });

  it("mini map fits 96px and has no links", () => {
    const { container } = render(
      <MemoryRouter>
        <LidMap layout={grid(4, 6)} occupants={{ R1C1: [pepper] }} size="mini" />
      </MemoryRouter>,
    );
    const hole = container.querySelector<HTMLElement>(".hole")!;
    expect(parseFloat(hole.style.width)).toBeLessThanOrEqual(12);
    expect(container.querySelector("a")).toBeNull();
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });
});
