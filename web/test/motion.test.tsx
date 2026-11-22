import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CountUp } from "../src/components/CountUp";
import { Skeleton } from "../src/components/Skeleton";
import { strings } from "../src/strings";
import { useWide } from "../src/useWide";
import { setMedia, setWide } from "./media";

afterEach(() => vi.useRealTimers());

function Probe() {
  return <p>{useWide() ? "wide" : "narrow"}</p>;
}

describe("motion and loading", () => {
  it("skeleton is announced as loading", () => {
    render(<Skeleton kind="rows" rows={3} />);
    expect(screen.getByRole("status", { name: strings.loading })).toHaveAttribute("aria-busy", "true");
  });

  it("count-up lands on the value", () => {
    vi.useFakeTimers();
    render(<CountUp value={245} format={(n) => `${n} g`} />);
    act(() => vi.advanceTimersByTime(450));
    expect(screen.getByText("245 g")).toBeInTheDocument();
  });

  it("count-up is instant with reduced motion", () => {
    setMedia({ "(prefers-reduced-motion: reduce)": true });
    render(<CountUp value={245} format={(n) => `${n} g`} />);
    expect(screen.getByText("245 g")).toBeInTheDocument();
  });

  it("useWide follows the media query", () => {
    render(<Probe />);
    expect(screen.getByText("narrow")).toBeInTheDocument();
    act(() => setWide(true));
    expect(screen.getByText("wide")).toBeInTheDocument();
  });
});
