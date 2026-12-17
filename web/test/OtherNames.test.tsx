import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { OtherNames } from "../src/components/OtherNames";
import { strings } from "../src/strings";

function Host({ start = [] as string[] }) {
  const [v, setV] = useState(start);
  return (
    <form>
      <OtherNames value={v} onChange={setV} ownName="Pot" />
      <output data-testid="out">{JSON.stringify(v)}</output>
    </form>
  );
}
const out = () => screen.getByTestId("out").textContent;

describe("OtherNames", () => {
  it("Other names is folded and says nothing when there are none", () => {
    const { container } = render(<Host />);
    expect(container.querySelector("details")).not.toHaveAttribute("open");
    expect(screen.getByText(strings.aliases.otherNames)).toBeInTheDocument();
    expect(container.querySelector("summary .muted")).toBeNull();
  });

  it("Other names summary says 1 other name and 2 other names", () => {
    const { rerender } = render(<Host start={["a"]} />);
    expect(screen.getByText("1 other name")).toBeInTheDocument();
    rerender(<Host start={["a", "b"]} />);
    expect(screen.getByText("1 other name")).toBeInTheDocument(); // state keeps its start
    render(<Host start={["a", "b"]} />);
    expect(screen.getByText("2 other names")).toBeInTheDocument();
  });

  it("Enter adds a name and the chip's remove button takes it away", async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.click(screen.getByText(strings.aliases.otherNames));
    await user.type(screen.getByRole("textbox", { name: strings.aliases.add }), "Rosie{Enter}");
    expect(out()).toBe('["Rosie"]');
    expect(screen.getByText("Rosie")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: strings.aliases.remove("Rosie") }));
    expect(out()).toBe("[]");
  });

  it("a comma or leaving the field also adds", async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.click(screen.getByText(strings.aliases.otherNames));
    const input = screen.getByRole("textbox", { name: strings.aliases.add });
    await user.type(input, "One,");
    await user.type(input, "Two");
    await user.tab();
    expect(out()).toBe('["One","Two"]');
  });

  it("says why a name is refused, in place", async () => {
    const user = userEvent.setup();
    render(<Host start={["Rosie"]} />);
    await user.click(screen.getByText(strings.aliases.otherNames));
    const input = screen.getByRole("textbox", { name: strings.aliases.add });
    await user.type(input, "rosie{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(strings.aliases.taken);
    expect(out()).toBe('["Rosie"]');
  });

  it("an eleventh other name is refused", async () => {
    const user = userEvent.setup();
    render(<Host start={Array.from({ length: 10 }, (_, i) => `n${i}`)} />);
    await user.click(screen.getByText(strings.aliases.otherNames));
    await user.type(screen.getByRole("textbox", { name: strings.aliases.add }), "extra{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(strings.aliases.tooMany);
  });
});
