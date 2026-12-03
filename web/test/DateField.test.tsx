import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { DateField, describeDay } from "../src/components/DateField";
import { strings } from "../src/strings";

const T = strings.dates;
const TODAY = "2026-11-23"; // a Monday

function Harness({ start = TODAY }: { start?: string }) {
  const [v, setV] = useState(start);
  return (
    <>
      <DateField label="Since" value={v} onChange={setV} today={TODAY} />
      <output data-testid="value">{v}</output>
    </>
  );
}
const value = () => screen.getByTestId("value").textContent;

describe("describeDay", () => {
  it("names today and yesterday, dates older days", () => {
    expect(describeDay("2026-11-23", TODAY)).toEqual({ main: "Today", side: "Mon 23 Nov" });
    expect(describeDay("2026-11-22", TODAY)).toEqual({ main: "Yesterday", side: "Sun 22 Nov" });
    expect(describeDay("2026-11-21", TODAY)).toEqual({ main: "21 Nov 2026", side: "Sat" });
  });
});

describe("DateField", () => {
  it("shows the value in our own words and is named by its label", () => {
    render(<Harness />);
    const field = screen.getByRole("button", { name: "Since" });
    expect(field).toHaveTextContent("TodayMon 23 Nov");
  });

  it("chips mark a day; Done applies it and closes the sheet", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Since" }));
    await user.click(screen.getByRole("button", { name: T.weekAgo }));
    expect(value()).toBe("2026-11-23"); // only marked until Done
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(value()).toBe("2026-11-16");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Since" })).toHaveTextContent("16 Nov 2026");
  });

  it("months go back but not past this one; later days can't be picked", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Since" }));
    expect(screen.getByText("November 2026")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: T.nextMonth })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Tue 24 Nov 2026" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Today, Mon 23 Nov" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: T.prevMonth }));
    expect(screen.getByText("October 2026")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Thu 1 Oct 2026" }));
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(value()).toBe("2026-10-01");
  });

  it("opens on the month of the picked day, Monday first", async () => {
    const user = userEvent.setup();
    render(<Harness start="2026-02-10" />);
    await user.click(screen.getByRole("button", { name: "Since" }));
    expect(screen.getByText("February 2026")).toBeInTheDocument();
    // 1 Feb 2026 is a Sunday: six blanks before it in a Monday-first grid.
    const grid = screen.getByRole("group", { name: "February 2026" });
    const cells = Array.from(grid.children);
    expect(cells.slice(7, 13).every((c) => c.textContent === "")).toBe(true);
    expect(cells[13]).toHaveTextContent("1");
  });
});

describe("DateField sheet subtitle", () => {
  it("reads like a date", async () => {
    const user = userEvent.setup();
    render(<Harness start="2026-10-05" />);
    await user.click(screen.getByRole("button", { name: "Since" }));
    expect(screen.getByText("Mon 5 Oct 2026")).toBeInTheDocument();
  });
});
