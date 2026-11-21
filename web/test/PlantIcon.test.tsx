import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlantIcon } from "../src/components/PlantIcon";

describe("PlantIcon", () => {
  it("shows the photo when there is one", () => {
    const { rerender } = render(<PlantIcon icon="pepper" photoUrl="/api/photos/p1/thumb" label="Habanero 1" />);
    expect(screen.getByRole("img", { name: "Habanero 1" })).toHaveAttribute("src", "/api/photos/p1/thumb");
    rerender(<PlantIcon icon="pepper" label="Habanero 1" />);
    const glyph = screen.getByRole("img", { name: "Habanero 1" });
    expect(glyph.tagName.toLowerCase()).toBe("span");
    expect(glyph.querySelector("svg")).not.toBeNull();
  });

  it("shows the care dot", () => {
    const { container } = render(<PlantIcon icon="tomato" label="Sungold" dot />);
    expect(container.querySelector(".plant-icon-dot")).not.toBeNull();
  });
});
