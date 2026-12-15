import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HeatedBadge } from "../src/components/HeatedBadge";
import { HEATED } from "./fixtures";

describe("HeatedBadge", () => {
  it("shows Heated with the setpoint when there is one", () => {
    render(<HeatedBadge heated={HEATED} />);
    expect(screen.getByText("Heated · 27 °C")).toBeInTheDocument();
  });

  it("shows just Heated without a setpoint", () => {
    render(<HeatedBadge heated={{ ...HEATED, setpoint_c: null }} />);
    expect(screen.getByText("Heated")).toBeInTheDocument();
  });

  it("renders nothing without a heater", () => {
    const { container } = render(<HeatedBadge heated={null} />);
    expect(container).toBeEmptyDOMElement();
    const { container: c2 } = render(<HeatedBadge heated={undefined} />);
    expect(c2).toBeEmptyDOMElement();
  });

  it("names the heater for assistive tech", () => {
    render(<HeatedBadge heated={HEATED} />);
    expect(screen.getByTitle("Heat mat, probe 25.5 °C")).toHaveAttribute("aria-label", "Heat mat, probe 25.5 °C");
    render(<HeatedBadge heated={{ ...HEATED, probe_c: null }} />);
    expect(screen.getByTitle("Heat mat")).toBeInTheDocument();
  });
});
