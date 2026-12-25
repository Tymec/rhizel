import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LazyGuideDoc } from "../src/components/guides/LazyGuideDoc";
import { strings } from "../src/strings";

vi.mock("../src/components/guides/GuideDoc", () => {
  throw new Error("Failed to fetch dynamically imported module");
});

it("loses only the document when its code can't load, not the page around it", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  render(
    <>
      <textarea aria-label="Text" defaultValue="Mine" />
      <LazyGuideDoc body="Mine" photos={[]} name="Watering" />
    </>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(strings.guides.docFailed);
  expect(screen.getByRole("textbox", { name: "Text" })).toHaveValue("Mine");
});
