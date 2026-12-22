import { BADGE_KINDS, type GearBadge } from "@rhizel/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AFFECTS_ID, GearRow, shownGear } from "../src/components/gear/GearRow";
import { HEATED } from "./fixtures";

const g = (kind: GearBadge["kind"], over: Partial<GearBadge> = {}): GearBadge => ({
  equipment_id: `${kind}-${over.name ?? "1"}`,
  kind,
  name: kind,
  whole_room: false,
  off: false,
  setpoint_c: null,
  ...over,
});
const icons = (c: HTMLElement) => [...c.querySelectorAll("[data-kind]")].map((e) => e.getAttribute("data-kind"));

describe("GearRow", () => {
  it("draws an icon for each kind and names it", () => {
    for (const kind of BADGE_KINDS) {
      const { container, unmount } = render(<GearRow thing={{ gear: [g(kind)] }} scope="card" />);
      expect(icons(container)).toEqual([kind]);
      expect(screen.getByRole("img").getAttribute("aria-label")).toBeTruthy();
      expect(container.querySelector("svg")).not.toBeNull();
      unmount();
    }
  });

  it("shows three kinds, then how many more, and still names them all", () => {
    const { container } = render(<GearRow thing={{ gear: BADGE_KINDS.map((k) => g(k)) }} scope="card" />);
    expect(icons(container)).toEqual(["light", "heater", "air_pump"]);
    expect(screen.getByText("+2")).toBeInTheDocument();
    expect(screen.getByRole("img").getAttribute("aria-label")?.split(", ")).toHaveLength(5);
  });

  it("a page shows every kind", () => {
    const { container } = render(<GearRow thing={{ gear: BADGE_KINDS.map((k) => g(k)) }} scope="page" />);
    expect(icons(container)).toEqual([...BADGE_KINDS]);
    expect(screen.queryByText(/^\+/)).toBeNull();
  });

  it("shows one heater with the nearest one's set point", () => {
    const gear = [
      g("light"),
      g("heater", { name: "Mat", setpoint_c: 27 }),
      g("heater", { name: "Room", setpoint_c: 22 }),
    ];
    const { container } = render(<GearRow thing={{ gear }} scope="page" />);
    expect(icons(container)).toEqual(["light", "heater"]);
    expect(screen.getByRole("img", { name: "Light, heater 27 °C" })).toBeInTheDocument();
    expect(screen.getByTitle("Mat, Room")).toHaveTextContent("27 °C");
  });

  it("marks a kind off only when all of it is off", () => {
    const { rerender, container } = render(<GearRow thing={{ gear: [g("fan", { off: true })] }} scope="card" />);
    expect(screen.getByRole("img", { name: "Fan off" })).toBeInTheDocument();
    expect(container.querySelector(".gear-off")).not.toBeNull();
    rerender(<GearRow thing={{ gear: [g("fan", { off: true }), g("fan", { name: "2" })] }} scope="card" />);
    expect(container.querySelector(".gear-off")).toBeNull();
  });

  it("puts a heater's probe reading in its tooltip", () => {
    const gear = [g("heater", { equipment_id: HEATED.equipment_id, name: "Heat mat" })];
    render(<GearRow thing={{ gear, heated: HEATED }} scope="card" />);
    expect(screen.getByTitle("Heat mat, probe 25.5 °C")).toBeInTheDocument();
  });

  it("leaves whole-room equipment off cards only", () => {
    const thing = { gear: [g("light", { whole_room: true })] };
    expect(shownGear(thing, "page")).toHaveLength(1);
    const { container } = render(<GearRow thing={thing} scope="card" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("falls back to `heated` when cached data has no gear, and renders nothing without either", () => {
    render(<GearRow thing={{ heated: HEATED }} scope="card" />);
    expect(screen.getByRole("img", { name: "Heater 27 °C" })).toBeInTheDocument();
    expect(render(<GearRow thing={{}} scope="page" />).container).toBeEmptyDOMElement();
    expect(render(<GearRow thing={{ heated: null, gear: [] }} scope="page" />).container).toBeEmptyDOMElement();
  });

  it("with `opens` is a button to What affects it, opening its fold", () => {
    render(
      <>
        <GearRow thing={{ gear: [g("pump")] }} scope="page" opens />
        <details>
          <section id={AFFECTS_ID} tabIndex={-1}>
            What affects it
          </section>
        </details>
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pump: see what affects it" }));
    expect(document.querySelector("details")?.open).toBe(true);
    expect(document.getElementById(AFFECTS_ID)).toHaveFocus();
  });
});
