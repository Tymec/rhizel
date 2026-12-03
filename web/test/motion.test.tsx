import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Skeleton } from "../src/components/Skeleton";
import { strings } from "../src/strings";
import { useWide } from "../src/useWide";
import { setWide } from "./media";

function Probe() {
  return <p>{useWide() ? "wide" : "narrow"}</p>;
}

describe("motion and loading", () => {
  it("skeleton is announced as loading", () => {
    render(<Skeleton kind="rows" rows={3} />);
    expect(screen.getByRole("status", { name: strings.loading })).toHaveAttribute("aria-busy", "true");
  });

  it("useWide follows the media query", () => {
    render(<Probe />);
    expect(screen.getByText("narrow")).toBeInTheDocument();
    act(() => setWide(true));
    expect(screen.getByText("wide")).toBeInTheDocument();
  });
});
